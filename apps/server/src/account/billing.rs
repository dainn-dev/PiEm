//! Thanh toán Việt Nam (PayOS / VietQR) và quản lý đơn hàng (L3).
//!
//! Luồng:
//! 0. (Tuỳ chọn) `POST /api/billing/quote` { plan, code? } → giá phải trả (flash sale / mã giảm giá / tặng ngày, xem
//!    `promo.rs`) để hiển thị trước khi tạo đơn.
//! 1. Client gọi `POST /api/billing/checkout` { plan: "pro_month" | "pro_year" | "pro_lifetime", promo? }
//!    → Tạo đơn hàng trong bảng `orders`, sinh orderCode duy nhất (số nguyên).
//!    → Nếu có cấu hình PayOS: gọi API tạo payment link của PayOS và trả URL / mã VietQR.
//!    → Nếu môi trường dev / chưa có PayOS: trả mock checkout URL / VietQR để thử nghiệm ngay.
//! 2. Webhook PayOS `POST /api/billing/webhook/payos`:
//!    → Kiểm tra chữ ký HMAC-SHA256 với checksum key.
//!    → Xử lý idempotent: kiểm tra trạng thái đơn, không cấp trùng 2 lần.
//!    → Nâng cấp tài khoản trong bảng `entitlements` lên Pro (30 ngày, 365 ngày hoặc trọn đời).
//! 3. Client polling `GET /api/billing/orders/{orderCode}` để biết đơn đã thanh toán xong chưa.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use ring::hmac;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::AccountState;
use super::auth::{AuthUser, parse_json};
use super::error::{ApiError, ApiResult};
use super::license::active_plan;
use super::util::random_bytes;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckoutRequest {
    pub plan: String,
    /// Mã giảm giá / tặng thêm ngày (tuỳ chọn). Giá luôn được máy chủ tính lại — không tin số tiền từ client.
    #[serde(default)]
    pub promo: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CheckoutResponse {
    pub order_code: i64,
    pub checkout_url: String,
    pub qr_code: Option<String>,
    pub amount: i64,
    /// Giá thường của gói (trước sale / mã).
    pub original: i64,
    /// Số đồng mã giảm (0 = không có mã giảm giá).
    pub discount: i64,
    /// Số ngày tặng thêm khi thanh toán (mã `bonus`).
    pub bonus_days: i64,
    /// Mã đã áp vào đơn.
    pub promo_code: Option<String>,
    pub description: String,
    /// Hạn thanh toán (ms): quá hạn thì đơn bị huỷ (xem [`ORDER_TTL_MS`]).
    pub expires_at: i64,
    /// Tên chủ tài khoản nhận tiền (PayOS trả về) để khách chuyển khoản tay; ngân hàng, số tài khoản và nội dung
    /// nằm sẵn trong chuỗi VietQR.
    pub account_name: Option<String>,
}

/// Đơn chưa thanh toán sau 10 phút thì bị huỷ (link PayOS cũng hết hạn cùng lúc nhờ `expiredAt`).
pub const ORDER_TTL_MS: i64 = 10 * 60 * 1000;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OrderSummary {
    pub order_code: i64,
    pub plan: String,
    pub amount: i64,
    pub status: String,
    pub created: i64,
    pub paid_at: Option<i64>,
    /// Giá thường lúc tạo đơn (đơn cũ: None).
    pub original_amount: Option<i64>,
    /// Mã khuyến mãi đã áp.
    pub promo_code: Option<String>,
    pub bonus_days: i64,
}

const ORDER_COLS: &str = "order_code, plan, amount, status, created, paid_at, original_amount, promo_code, bonus_days";

fn order_summary(r: &rusqlite::Row<'_>) -> rusqlite::Result<OrderSummary> {
    Ok(OrderSummary {
        order_code: r.get(0)?,
        plan: r.get(1)?,
        amount: r.get(2)?,
        status: r.get(3)?,
        created: r.get(4)?,
        paid_at: r.get(5)?,
        original_amount: r.get(6)?,
        promo_code: r.get(7)?,
        bonus_days: r.get(8)?,
    })
}

/// Bảng giá Pro (đồng). Soạn ở mục "Bảng giá" trong Strapi, đi theo bản phát hành nội dung (xem `content.rs`).
///
/// Flash sale (tự áp, không cần mã): `salePercent` (1–90 %, cho mọi gói) và / hoặc giá sale riêng từng gói
/// (`saleMonth` / `saleYear` / `saleLifetime`, ưu tiên hơn %), trong khoảng `[saleStartsAt, saleEndsAt)` (bỏ trống =
/// không giới hạn phía đó), nhãn `saleLabel` (vd "Black Friday"). Mã giảm giá không cộng dồn với sale — xem `promo.rs`.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prices {
    pub pro_month: i64,
    pub pro_year: i64,
    pub pro_lifetime: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sale_percent: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sale_month: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sale_year: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sale_lifetime: Option<i64>,
    /// ms epoch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sale_starts_at: Option<i64>,
    /// ms epoch (không gồm).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sale_ends_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sale_label: Option<String>,
}

/// Giá khi CMS chưa phát hành bảng giá.
pub const DEFAULT_PRICES: Prices = Prices {
    pro_month: 99_000,
    pro_year: 399_000,
    pro_lifetime: 999_000,
    sale_percent: None,
    sale_month: None,
    sale_year: None,
    sale_lifetime: None,
    sale_starts_at: None,
    sale_ends_at: None,
    sale_label: None,
};

/// Số tiền tối thiểu của một đơn (PayOS cần số tiền nguyên dương; dưới 1.000 đ ngân hàng không nhận).
pub const MIN_AMOUNT: i64 = 1_000;

/// Flash sale đang áp cho một giá: nhãn và lúc kết thúc (ms; None = chưa định ngày kết thúc).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleInfo {
    pub label: Option<String>,
    pub ends_at: Option<i64>,
}

impl Prices {
    /// Giá hợp lệ: số nguyên đồng trong [1.000 đ, 100.000.000 đ] (PayOS cần số tiền nguyên dương); sale: % 1–90, giá
    /// sale từng gói trong [1.000 đ, giá thường), bắt đầu trước kết thúc, nhãn ≤ 40 ký tự, có nhãn / thời gian thì phải
    /// có % hoặc giá sale.
    pub fn check(&self) -> Result<(), String> {
        for (name, v) in [("proMonth", self.pro_month), ("proYear", self.pro_year), ("proLifetime", self.pro_lifetime)] {
            if !(MIN_AMOUNT..=100_000_000).contains(&v) {
                return Err(format!("{name} = {v} ngoài khoảng 1.000 – 100.000.000 đ"));
            }
        }
        if let Some(p) = self.sale_percent
            && !(1..=90).contains(&p)
        {
            return Err(format!("salePercent = {p}: phần trăm sale phải từ 1 tới 90"));
        }
        for (name, sale, regular) in [
            ("saleMonth", self.sale_month, self.pro_month),
            ("saleYear", self.sale_year, self.pro_year),
            ("saleLifetime", self.sale_lifetime, self.pro_lifetime),
        ] {
            if let Some(s) = sale
                && !(MIN_AMOUNT..regular).contains(&s)
            {
                return Err(format!("{name} = {s}: giá sale phải từ 1.000 đ và thấp hơn giá thường {regular} đ"));
            }
        }
        if let (Some(s), Some(e)) = (self.sale_starts_at, self.sale_ends_at)
            && s >= e
        {
            return Err("thời gian bắt đầu sale (saleStartsAt) phải trước thời gian kết thúc (saleEndsAt)".into());
        }
        if self.sale_label.as_ref().is_some_and(|l| l.chars().count() > 40) {
            return Err("nhãn sale (saleLabel) dài quá 40 ký tự".into());
        }
        let configured = self.sale_label.is_some() || self.sale_starts_at.is_some() || self.sale_ends_at.is_some();
        if configured && !self.has_sale() {
            return Err("có nhãn / thời gian sale nhưng chưa có phần trăm sale (salePercent) hay giá sale gói nào".into());
        }
        Ok(())
    }

    /// Giá thường của gói.
    pub fn amount(&self, plan: &str) -> Option<i64> {
        match plan {
            "pro_month" => Some(self.pro_month),
            "pro_year" => Some(self.pro_year),
            "pro_lifetime" => Some(self.pro_lifetime),
            _ => None,
        }
    }

    fn has_sale(&self) -> bool {
        self.sale_percent.is_some() || self.sale_month.is_some() || self.sale_year.is_some() || self.sale_lifetime.is_some()
    }

    /// Sale đang chạy lúc `now`.
    pub fn sale_live(&self, now: i64) -> bool {
        self.has_sale() && self.sale_starts_at.is_none_or(|s| now >= s) && self.sale_ends_at.is_none_or(|e| now < e)
    }

    /// Giá sale của gói lúc `now` (None = không sale gói này, hoặc giá sale không thấp hơn giá thường).
    pub fn sale_amount(&self, plan: &str, now: i64) -> Option<i64> {
        if !self.sale_live(now) {
            return None;
        }
        let regular = self.amount(plan)?;
        let own = match plan {
            "pro_month" => self.sale_month,
            "pro_year" => self.sale_year,
            _ => self.sale_lifetime,
        };
        let amount = own.or_else(|| self.sale_percent.map(|p| regular - (regular * p + 50) / 100))?.max(MIN_AMOUNT);
        (amount < regular).then_some(amount)
    }

    pub fn sale_info(&self) -> SaleInfo {
        SaleInfo { label: self.sale_label.clone(), ends_at: self.sale_ends_at }
    }
}

/// Mô tả (không dấu, cho PayOS) và số ngày cộng thêm của gói. Giá xem [`Prices`].
pub fn plan_details(plan: &str) -> Option<(&'static str, Option<i64>)> {
    match plan {
        "pro_month" => Some(("PiEm Pro 1 thang", Some(30))),
        "pro_year" => Some(("PiEm Pro 1 nam", Some(365))),
        "pro_lifetime" => Some(("PiEm Pro Tron Doi", None)),
        _ => None,
    }
}

/// `GET /api/billing/plans` (công khai): giá đang bán, để web / app hiển thị đúng giá CMS. Mỗi gói
/// `{ id, amount (giá phải trả, đã tính flash sale), original (giá thường), days, sale: { label, endsAt } | null }`.
pub async fn plans(State(state): State<AccountState>) -> Json<Value> {
    let p = state.content.prices();
    let now = state.now();
    let rows: Vec<Value> = super::promo::PLAN_IDS
        .iter()
        .map(|id| {
            let sale = p.sale_amount(id, now);
            json!({
                "id": id,
                "amount": sale.or(p.amount(id)),
                "original": p.amount(id),
                "days": plan_details(id).and_then(|d| d.1),
                "sale": sale.map(|_| p.sale_info()),
            })
        })
        .collect();
    Json(json!({ "plans": rows }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteRequest {
    pub plan: String,
    #[serde(default)]
    pub code: Option<String>,
}

/// Mã người dùng gửi lên (đã chuẩn hoá); rỗng → None.
fn promo_input(code: Option<&str>) -> Option<String> {
    code.map(super::promo::normalize).filter(|c| !c.is_empty())
}

/// `POST /api/billing/quote` `{ plan, code? }` → [`super::promo::Quote`]. Không kèm mã thì không cần đăng nhập; kèm mã
/// thì cần (điều kiện mã xét theo tài khoản). Mã sai điều kiện → 400 có `code` (xem `promo::promo_error`).
pub async fn quote(
    State(state): State<AccountState>,
    user: Result<AuthUser, ApiError>,
    body: axum::body::Bytes,
) -> ApiResult<Json<super::promo::Quote>> {
    let req: QuoteRequest = parse_json(&body)?;
    let code = promo_input(req.code.as_deref());
    let prices = state.content.prices();
    let now = state.now();
    let q = match code {
        None => super::promo::quote(&prices, &req.plan, None, now),
        Some(code) => {
            let uid = user?.id;
            let plan = req.plan.clone();
            state
                .db
                .call(move |c| Ok(super::promo::quote_for(c, &prices, &uid, &plan, Some(&code), now)?))
                .await?
                .map_err(super::promo::promo_error)?
        }
    };
    q.map(Json).ok_or_else(|| ApiError::bad_request("Gói không hợp lệ"))
}

/// Tính chữ ký HMAC-SHA256 dạng hex bằng `ring::hmac`.
pub fn hmac_sha256_hex(key: &str, data: &str) -> String {
    let s_key = hmac::Key::new(hmac::HMAC_SHA256, key.as_bytes());
    let tag = hmac::sign(&s_key, data.as_bytes());
    tag.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

/// Ký dữ liệu tạo payment link theo chuẩn PayOS.
pub fn sign_payos_payment_request(
    checksum_key: &str,
    amount: i64,
    cancel_url: &str,
    description: &str,
    order_code: i64,
    return_url: &str,
) -> String {
    let data_str = format!(
        "amount={amount}&cancelUrl={cancel_url}&description={description}&orderCode={order_code}&returnUrl={return_url}"
    );
    hmac_sha256_hex(checksum_key, &data_str)
}

/// Sinh mã đơn hàng số nguyên 6 số duy nhất không trùng.
fn generate_order_code(c: &Connection, now: i64) -> rusqlite::Result<i64> {
    for _ in 0..100 {
        let rand_val = u32::from_le_bytes(random_bytes::<4>()) % 90 + 10;
        let code = (now % 10_000_000) * 100 + (rand_val as i64);
        let exists: bool = c
            .query_row("SELECT 1 FROM orders WHERE order_code = ?1", [code], |_| Ok(true))
            .optional()?
            .unwrap_or(false);
        if !exists {
            return Ok(code);
        }
    }
    Ok(now)
}

/// Tạo đơn hàng và thanh toán (`POST /api/billing/checkout`).
pub async fn checkout(
    State(state): State<AccountState>,
    user: AuthUser,
    body: axum::body::Bytes,
) -> ApiResult<Json<CheckoutResponse>> {
    let req: CheckoutRequest = parse_json(&body)?;
    let (desc, _) = plan_details(&req.plan).ok_or_else(|| ApiError::bad_request("Gói không hợp lệ"))?;
    let prices = state.content.prices();
    let promo = promo_input(req.promo.as_deref());

    let now = state.now();
    let order_id = format!("ord_{}", uuid::Uuid::new_v4().simple());
    let uid = user.id.clone();
    let email = user.email.clone();
    let plan = req.plan.clone();

    let (order_code, q) = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let q = match super::promo::quote_for(&tx, &prices, &uid, &plan, promo.as_deref(), now)? {
                Ok(Some(q)) => q,
                Ok(None) => return Err(ApiError::bad_request("Gói không hợp lệ")),
                Err(e) => return Err(super::promo::promo_error(e)),
            };
            let code = generate_order_code(&tx, now)?;
            tx.execute(
                "INSERT INTO orders (id, user_id, email, order_code, plan, amount, currency, status, provider, created, updated,
                                     original_amount, promo_code, discount, bonus_days)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'VND', 'pending', 'payos', ?7, ?7, ?8, ?9, ?10, ?11)",
                params![order_id, uid, email, code, plan, q.amount, now, q.original, q.applied_code(), q.discount, q.bonus_days],
            )?;
            tx.commit()?;
            Ok((code, q))
        })
        .await?;
    let amount = q.amount;
    let promo_code = q.applied_code().map(str::to_string);

    let public_url = &state.cfg.public_url;
    let return_url = format!("{public_url}/?order={order_code}&status=success");
    let cancel_url = format!("{public_url}/?order={order_code}&status=cancelled");

    // Nếu có cấu hình PayOS thật: gọi API PayOS
    if let (Some(client_id), Some(api_key), Some(checksum_key)) = (
        &state.cfg.payos_client_id,
        &state.cfg.payos_api_key,
        &state.cfg.payos_checksum_key,
    ) {
        let signature = sign_payos_payment_request(checksum_key, amount, &cancel_url, desc, order_code, &return_url);
        let payos_body = json!({
            "orderCode": order_code,
            "amount": amount,
            "description": desc,
            "cancelUrl": cancel_url,
            "returnUrl": return_url,
            // PayOS tự khoá link sau thời điểm này (giây Unix); không nằm trong chữ ký.
            "expiredAt": (now + ORDER_TTL_MS) / 1000,
            "signature": signature
        });

        let client = reqwest::Client::new();
        let resp = client
            .post("https://api-merchant.payos.vn/v2/payment-requests")
            .header("x-client-id", client_id)
            .header("x-api-key", api_key)
            .json(&payos_body)
            .send()
            .await
            .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, format!("Lỗi gọi PayOS: {e}")))?;

        let payos_res: Value = resp
            .json()
            .await
            .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, format!("Lỗi đọc phản hồi PayOS: {e}")))?;

        if payos_res["code"].as_str() == Some("00") {
            let data = &payos_res["data"];
            let checkout_url = data["checkoutUrl"].as_str().unwrap_or("").to_string();
            let qr_code = data["qrCode"].as_str().map(|s| s.to_string());
            let account_name = data["accountName"].as_str().filter(|s| !s.is_empty()).map(|s| s.to_string());

            let (cu, qr) = (checkout_url.clone(), qr_code.clone());
            let _ = state
                .db
                .call(move |c| {
                    c.execute(
                        "UPDATE orders SET payment_link = ?1, qr_code = ?2 WHERE order_code = ?3",
                        params![cu, qr, order_code],
                    )?;
                    Ok(())
                })
                .await;

            return Ok(Json(CheckoutResponse {
                order_code,
                checkout_url,
                qr_code,
                amount,
                original: q.original,
                discount: q.discount,
                bonus_days: q.bonus_days,
                promo_code,
                description: desc.to_string(),
                expires_at: now + ORDER_TTL_MS,
                account_name,
            }));
        } else {
            let err_msg = payos_res["desc"].as_str().unwrap_or("Không tạo được link thanh toán");
            return Err(ApiError::new(StatusCode::BAD_GATEWAY, err_msg));
        }
    }

    // Chế độ Dev / Sandbox (khi chưa cấu hình PayOS):
    let mock_checkout_url = format!("{public_url}/?mock_checkout={order_code}&amount={amount}");
    let mock_qr = format!("vietqr://mock?order={order_code}&amount={amount}");

    let (cu, qr) = (mock_checkout_url.clone(), mock_qr.clone());
    let _ = state
        .db
        .call(move |c| {
            c.execute(
                "UPDATE orders SET payment_link = ?1, qr_code = ?2 WHERE order_code = ?3",
                params![cu, qr, order_code],
            )?;
            Ok(())
        })
        .await;

    Ok(Json(CheckoutResponse {
        order_code,
        checkout_url: mock_checkout_url,
        qr_code: Some(mock_qr),
        amount,
        original: q.original,
        discount: q.discount,
        bonus_days: q.bonus_days,
        promo_code,
        description: desc.to_string(),
        expires_at: now + ORDER_TTL_MS,
        account_name: None,
    }))
}

/// Kiểm tra trạng thái đơn hàng (`GET /api/billing/orders/{orderCode}`).
pub async fn get_order(
    State(state): State<AccountState>,
    user: AuthUser,
    Path(order_code): Path<i64>,
) -> ApiResult<Json<OrderSummary>> {
    let uid = user.id.clone();
    let order = state
        .db
        .call(move |c| {
            Ok(c.query_row(
                &format!("SELECT {ORDER_COLS} FROM orders WHERE order_code = ?1 AND user_id = ?2"),
                params![order_code, uid],
                order_summary,
            )
            .optional()?)
        })
        .await?;

    let order = order.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Không tìm thấy đơn hàng"))?;
    Ok(Json(order))
}

/// Liệt kê các đơn hàng của người dùng (`GET /api/billing/orders`).
pub async fn list_orders(
    State(state): State<AccountState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<OrderSummary>>> {
    let uid = user.id.clone();
    let orders = state
        .db
        .call(move |c| {
            let mut stmt =
                c.prepare(&format!("SELECT {ORDER_COLS} FROM orders WHERE user_id = ?1 ORDER BY created DESC LIMIT 50"))?;
            let rows = stmt.query_map([&uid], order_summary)?;
            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
        .await?;
    Ok(Json(orders))
}

/// Người mua (None = tài khoản đã xoá), gói, trạng thái, số ngày tặng thêm, mã khuyến mãi của đơn.
type PaidOrderRow = (Option<String>, String, String, i64, Option<String>);

/// Hàm áp dụng thanh toán thành công vào đơn hàng và cấp quyền Pro (Idempotent).
/// Trả `None` nếu không có đơn; `Some((None, plan, _))` nếu đơn thuộc tài khoản đã xoá (ghi nhận tiền, không cấp Pro).
/// Phần tử thứ ba = lần này mới chuyển sang đã thanh toán (webhook gửi lại / đã ghi nhận trước đó → `false`), để chỉ
/// gửi biên nhận một lần.
pub fn apply_successful_payment(
    c: &Connection,
    order_code: i64,
    provider_order_id: Option<&str>,
    now: i64,
) -> rusqlite::Result<Option<(Option<String>, String, bool)>> {
    let row: Option<PaidOrderRow> = c
        .query_row(
            "SELECT user_id, plan, status, bonus_days, promo_code FROM orders WHERE order_code = ?1",
            [order_code],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;

    let Some((user_id, plan, status, bonus_days, promo_code)) = row else {
        return Ok(None);
    };
    // Tài khoản đã bị xoá trước khi tiền về: vẫn ghi nhận đơn đã thanh toán (để hoàn tiền), nhưng không còn ai để cấp Pro.
    let Some(user_id) = user_id else {
        if status != "paid" {
            c.execute(
                "UPDATE orders SET status = 'paid', provider_order_id = ?1, paid_at = ?2, updated = ?2 WHERE order_code = ?3",
                params![provider_order_id, now, order_code],
            )?;
        }
        return Ok(Some((None, plan, false)));
    };

    // Idempotent: nếu đã thanh toán rồi thì không làm gì thêm
    if status == "paid" {
        return Ok(Some((Some(user_id), plan, false)));
    }

    // Cập nhật trạng thái đơn hàng
    c.execute(
        "UPDATE orders SET status = 'paid', provider_order_id = ?1, paid_at = ?2, updated = ?2 WHERE order_code = ?3",
        params![provider_order_id, now, order_code],
    )?;

    // Tính ngày hết hạn gói Pro (gói có thời hạn + ngày tặng thêm của mã `bonus`)
    let (_, days) = plan_details(&plan).unwrap_or(("", Some(30)));
    let days = days.map(|d| d + bonus_days.max(0));
    let current_plan = active_plan(c, &user_id, now)?;
    let current_expires: Option<i64> = c
        .query_row("SELECT expires FROM entitlements WHERE user_id = ?1", [&user_id], |r| r.get(0))
        .optional()?
        .flatten();

    let new_expires = match days {
        None => None, // Trọn đời
        Some(d) => {
            let base_time = if current_plan == Some("pro") && current_expires.is_some_and(|e| e > now) {
                current_expires.unwrap()
            } else {
                now
            };
            Some(base_time + d * 86_400_000)
        }
    };

    // Cấp quyền Pro vào entitlements
    c.execute(
        "INSERT INTO entitlements (user_id, plan, expires, trial_used, source, updated)
         VALUES (?1, 'pro', ?2, 1, 'payos', ?3)
         ON CONFLICT(user_id) DO UPDATE SET plan = 'pro', expires = ?2, source = 'payos', updated = ?3",
        params![user_id, new_expires, now],
    )?;

    // Mã khuyến mãi của đơn: chỉ tính lượt khi đã thanh toán, một lần (kiểm tra lỏng — không làm hỏng đơn đã trả).
    if let Some(code) = &promo_code {
        super::promo::record_redemption(c, code, &user_id, order_code, now)?;
    }

    super::notify::emit(c, &user_id, &super::events::payment_ok(order_code), now)?;
    // Đơn đầu tiên của người được giới thiệu → cả hai được cộng Pro (idempotent, xem `referral.rs`).
    super::referral::on_paid(c, &user_id, order_code, now)?;
    Ok(Some((Some(user_id), plan, true)))
}

/// Email, tên, gói, số tiền, lúc thanh toán, hạn Pro — dữ liệu cho thư biên nhận của một đơn đã thanh toán.
type ReceiptRow = (String, Option<String>, String, i64, Option<i64>, Option<i64>);

fn receipt_row(c: &Connection, order_code: i64) -> rusqlite::Result<Option<ReceiptRow>> {
    c.query_row(
        "SELECT u.email, u.name, o.plan, o.amount, o.paid_at, e.expires
         FROM orders o JOIN users u ON u.id = o.user_id
         LEFT JOIN entitlements e ON e.user_id = o.user_id
         WHERE o.order_code = ?1 AND o.status = 'paid'",
        [order_code],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
    )
    .optional()
}

/// Gửi biên nhận cho đơn vừa thanh toán (chạy nền; lỗi chỉ ghi log).
pub(crate) fn send_receipt(state: &AccountState, order_code: i64) {
    if !state.mailer.delivers() {
        return;
    }
    let st = state.clone();
    tokio::spawn(async move {
        let row = st.db.call(move |c| Ok(receipt_row(c, order_code)?)).await;
        let Ok(Some((email, name, plan, amount, paid_at, expires))) = row else {
            eprintln!("biên nhận đơn {order_code}: không đọc được đơn / người dùng");
            return;
        };
        let receipt = super::mail_templates::Receipt {
            name: name.as_deref(),
            plan: &plan,
            amount,
            order_code,
            paid_at: paid_at.unwrap_or_else(|| st.now()),
            expires,
        };
        let mail = super::mail_templates::receipt(&receipt, &st.cfg.public_url);
        if let Err(e) = st.mailer.send_mail(&email, &mail).await {
            eprintln!("gửi biên nhận đơn {order_code} lỗi: {e}");
        }
    });
}

/// Chuỗi ký của PayOS: các khoá của `data` theo thứ tự chữ cái, `khoá=giá trị` nối bằng `&`; null / "null" /
/// "undefined" thành chuỗi rỗng (vẫn giữ khoá), mảng / object ghi dạng JSON — như SDK chính thức của PayOS.
pub fn payos_signature_data(map: &serde_json::Map<String, Value>) -> String {
    let mut keys: Vec<&String> = map.keys().collect();
    keys.sort();
    keys.into_iter()
        .map(|k| {
            let v = match &map[k] {
                Value::Null => String::new(),
                Value::String(s) if s == "null" || s == "undefined" => String::new(),
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            format!("{k}={v}")
        })
        .collect::<Vec<_>>()
        .join("&")
}

/// Webhook nhận thông báo từ PayOS (`POST /api/billing/webhook/payos`).
pub async fn payos_webhook(
    State(state): State<AccountState>,
    body: axum::body::Bytes,
) -> ApiResult<Json<Value>> {
    let payload: Value = parse_json(&body)?;
    let data = &payload["data"];
    let signature = payload["signature"].as_str().ok_or_else(|| ApiError::bad_request("Thiếu chữ ký webhook"))?;

    // Xác thực chữ ký. Không có checksum key (chưa bật PayOS) thì không nhận webhook nào — nếu không, ai cũng có thể
    // gửi orderCode để tự đánh dấu đơn đã thanh toán.
    let Some(checksum_key) = &state.cfg.payos_checksum_key else {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Chưa cấu hình PayOS"));
    };
    let Some(map) = data.as_object() else {
        return Err(ApiError::bad_request("Dữ liệu webhook data không phải object"));
    };
    if signature != hmac_sha256_hex(checksum_key, &payos_signature_data(map)) {
        return Err(ApiError::bad_request("Chữ ký webhook PayOS không hợp lệ"));
    }

    // Chỉ "00" là giao dịch thành công; trạng thái khác vẫn trả 200 để PayOS không gửi lại.
    let ok = payload["code"].as_str() == Some("00") && data["code"].as_str().is_none_or(|c| c == "00");
    let order_code = data["orderCode"].as_i64().ok_or_else(|| ApiError::bad_request("Thiếu orderCode"))?;
    if !ok {
        eprintln!("PayOS webhook: đơn {order_code} không thành công (code {})", payload["code"]);
        return Ok(Json(json!({ "success": true, "code": "00" })));
    }
    let provider_order_id = data["paymentLinkId"].as_str().map(|s| s.to_string());
    let now = state.now();

    let res = state
        .db
        .call(move |c| Ok(apply_successful_payment(c, order_code, provider_order_id.as_deref(), now)?))
        .await?;

    // Đơn không có ở đây (vd. PayOS gửi dữ liệu mẫu khi xác nhận URL webhook): vẫn trả 200, chỉ ghi log.
    match res {
        None => eprintln!("PayOS webhook: không có đơn {order_code} (bỏ qua)"),
        Some((Some(_), _, true)) => send_receipt(&state, order_code),
        Some(_) => {}
    }

    Ok(Json(json!({ "success": true, "code": "00" })))
}

/// Giả lập thanh toán thành công trong môi trường Dev/Test (`POST /api/billing/mock-pay/{orderCode}`).
pub async fn mock_pay(
    State(state): State<AccountState>,
    Path(order_code): Path<i64>,
) -> ApiResult<Json<Value>> {
    if !state.cfg.dev {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Chỉ khả dụng trong môi trường phát triển"));
    }
    let now = state.now();
    let res = state
        .db
        .call(move |c| Ok(apply_successful_payment(c, order_code, Some("mock-payos-id"), now)?))
        .await?;

    match res {
        None => return Err(ApiError::new(StatusCode::NOT_FOUND, "Không tìm thấy đơn hàng")),
        Some((Some(_), _, true)) => send_receipt(&state, order_code),
        Some(_) => {}
    }

    Ok(Json(json!({ "success": true, "orderCode": order_code, "status": "paid" })))
}

/// Hoàn tiền một đơn đã thanh toán (idempotent): đánh dấu `refunded`, thu lại thời hạn Pro của đơn đó nếu Pro đang đến
/// từ thanh toán — gói tháng / năm trừ số ngày của gói và số ngày tặng thêm của mã (không lùi quá hiện tại), trọn đời thì kết thúc ngay (trừ khi còn
/// đơn trọn đời khác đã thanh toán). Trả `None` nếu không có đơn; `Some(false)` nếu đơn không ở trạng thái hoàn được.
pub fn refund_order(c: &Connection, order_code: i64, note: Option<&str>, now: i64) -> rusqlite::Result<Option<bool>> {
    let row: Option<(Option<String>, String, String, i64)> = c
        .query_row("SELECT user_id, plan, status, bonus_days FROM orders WHERE order_code = ?1", [order_code], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .optional()?;
    let Some((user_id, plan, status, bonus_days)) = row else { return Ok(None) };
    if status == "refunded" {
        return Ok(Some(true));
    }
    if status != "paid" {
        return Ok(Some(false));
    }
    c.execute(
        "UPDATE orders SET status = 'refunded', refunded_at = ?1, refund_note = ?2, updated = ?1 WHERE order_code = ?3",
        params![now, note, order_code],
    )?;
    let Some(uid) = user_id else { return Ok(Some(true)) };
    super::notify::emit(c, &uid, &super::events::refunded(order_code), now)?;
    let ent: Option<(Option<i64>, Option<String>)> = c
        .query_row("SELECT expires, source FROM entitlements WHERE user_id = ?1", [&uid], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let Some((expires, Some(source))) = ent else { return Ok(Some(true)) };
    if source != "payos" {
        return Ok(Some(true));
    }
    let new_expires = match (plan_details(&plan).and_then(|p| p.1), expires) {
        // Trọn đời: còn đơn trọn đời khác đã thanh toán thì giữ.
        (None, _) => {
            let other: bool = c
                .query_row(
                    "SELECT 1 FROM orders WHERE user_id = ?1 AND plan = 'pro_lifetime' AND status = 'paid' LIMIT 1",
                    [&uid],
                    |_| Ok(true),
                )
                .optional()?
                .is_some();
            if other { None } else { Some(now) }
        }
        // Gói có thời hạn: trừ cả số ngày tặng thêm của mã `bonus` đã cấp cùng đơn.
        (Some(days), Some(e)) => Some((e - (days + bonus_days.max(0)) * 86_400_000).max(now)),
        // Đang trọn đời nhưng hoàn đơn có thời hạn: thời hạn không đổi.
        (Some(_), None) => None,
    };
    c.execute("UPDATE entitlements SET expires = ?1, updated = ?2 WHERE user_id = ?3", params![new_expires, now, uid])?;
    Ok(Some(true))
}

#[derive(serde::Deserialize, Default)]
pub struct RefundBody {
    #[serde(default)]
    note: Option<String>,
}

/// `POST /api/admin/orders/{orderCode}/refund` — dùng bởi Strapi khi biên tập viên đặt đơn sang "refunded".
pub async fn admin_refund(
    State(state): State<AccountState>,
    admin: super::admin::AdminUser,
    Path(order_code): Path<i64>,
    body: axum::body::Bytes,
) -> ApiResult<Json<Value>> {
    let body: RefundBody = if body.is_empty() { RefundBody::default() } else { parse_json(&body)? };
    let note = body.note.map(|n| n.trim().chars().take(500).collect::<String>()).filter(|n| !n.is_empty());
    let now = state.now();
    let actor = admin.email.clone();
    let res = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let r = refund_order(&tx, order_code, note.as_deref(), now)?;
            if r == Some(true) {
                super::admin::log_action(&tx, &actor, "refund_order", Some(&order_code.to_string()), note.as_deref(), now)?;
            }
            tx.commit()?;
            Ok(r)
        })
        .await?;
    match res {
        None => Err(ApiError::new(StatusCode::NOT_FOUND, "Không tìm thấy đơn hàng")),
        Some(false) => Err(ApiError::bad_request("Chỉ hoàn tiền được đơn đã thanh toán")),
        Some(true) => Ok(Json(json!({ "ok": true, "orderCode": order_code, "status": "refunded" }))),
    }
}

// ─────────────────────────────── Huỷ đơn quá hạn ───────────────────────────────

/// Đơn `pending` tạo trước `cutoff` (mã đơn, có phải link PayOS thật không).
pub fn stale_pending_orders(c: &Connection, cutoff: i64) -> rusqlite::Result<Vec<(i64, bool)>> {
    let mut st = c.prepare(
        "SELECT order_code, payment_link IS NOT NULL AND payment_link NOT LIKE '%mock_checkout%' FROM orders
         WHERE status = 'pending' AND created < ?1 ORDER BY created LIMIT 100",
    )?;
    st.query_map([cutoff], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()
}

/// Huỷ một đơn còn `pending` (không đụng đơn đã thanh toán trong lúc đó). Trả true nếu đã huỷ.
pub fn cancel_order(c: &Connection, order_code: i64, now: i64) -> rusqlite::Result<bool> {
    Ok(c.execute(
        "UPDATE orders SET status = 'cancelled', updated = ?1 WHERE order_code = ?2 AND status = 'pending'",
        params![now, order_code],
    )? > 0)
}

/// Hỏi PayOS trạng thái link: `Ok(Some("PAID" | "PENDING" | "CANCELLED" | "EXPIRED" | …))`; `Ok(None)` nếu PayOS không
/// có đơn này; `Err` nếu lỗi mạng (thử lại lượt sau).
async fn payos_status(client: &reqwest::Client, cid: &str, key: &str, order_code: i64) -> Result<Option<String>, ()> {
    let r = client
        .get(format!("https://api-merchant.payos.vn/v2/payment-requests/{order_code}"))
        .header("x-client-id", cid)
        .header("x-api-key", key)
        .send()
        .await
        .map_err(|_| ())?;
    if r.status().is_server_error() {
        return Err(());
    }
    let v: Value = r.json().await.map_err(|_| ())?;
    if v["code"].as_str() != Some("00") {
        return Ok(None);
    }
    Ok(v["data"]["status"].as_str().map(|s| s.to_string()))
}

async fn payos_cancel(client: &reqwest::Client, cid: &str, key: &str, order_code: i64) {
    let res = client
        .post(format!("https://api-merchant.payos.vn/v2/payment-requests/{order_code}/cancel"))
        .header("x-client-id", cid)
        .header("x-api-key", key)
        .json(&json!({ "cancellationReason": "Quá 10 phút chưa thanh toán" }))
        .send()
        .await;
    if let Err(e) = res {
        eprintln!("PayOS: huỷ link đơn {order_code} lỗi: {e}");
    }
}

impl AccountState {
    /// Mỗi phút: đơn chưa thanh toán quá [`ORDER_TTL_MS`] → hỏi PayOS (lỡ webhook mà khách đã trả thì ghi nhận thanh
    /// toán), còn lại huỷ link PayOS và đặt `cancelled`. Tiền về sau khi đã huỷ vẫn được ghi nhận qua webhook.
    pub fn spawn_order_expiry(self) {
        tokio::spawn(async move {
            let _ = rustls::crypto::ring::default_provider().install_default();
            let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().ok();
            let mut tick = tokio::time::interval(std::time::Duration::from_secs(60));
            loop {
                tick.tick().await;
                let now = self.now();
                let Ok(stale) = self.db.call(move |c| Ok(stale_pending_orders(c, now - ORDER_TTL_MS)?)).await else {
                    continue;
                };
                let payos = match (&self.cfg.payos_client_id, &self.cfg.payos_api_key, &client) {
                    (Some(cid), Some(key), Some(cl)) => Some((cid.clone(), key.clone(), cl.clone())),
                    _ => None,
                };
                for (code, real) in stale {
                    if let (true, Some((cid, key, cl))) = (real, &payos) {
                        match payos_status(cl, cid, key, code).await.as_ref().map(|s| s.as_deref()) {
                            Ok(Some("PAID")) => {
                                let now = self.now();
                                let res = self.db.call(move |c| Ok(apply_successful_payment(c, code, None, now)?)).await;
                                eprintln!("Đơn {code}: PayOS báo đã thanh toán (lỡ webhook) → ghi nhận");
                                if let Ok(Some((Some(_), _, true))) = res {
                                    send_receipt(&self, code);
                                }
                                continue;
                            }
                            Ok(Some("PENDING")) | Ok(Some("PROCESSING")) => payos_cancel(cl, cid, key, code).await,
                            Ok(_) => {}
                            // Không hỏi được PayOS: để lượt sau.
                            Err(()) => continue,
                        }
                    }
                    let now = self.now();
                    if let Ok(true) = self.db.call(move |c| Ok(cancel_order(c, code, now)?)).await {
                        eprintln!("Đơn {code}: quá 10 phút chưa thanh toán → huỷ");
                    }
                }
            }
        });
    }
}

#[cfg(test)]
mod expiry_tests {
    use super::*;
    use crate::account::Db;

    #[test]
    fn stale_orders_are_cancelled_but_paid_ones_untouched() {
        let db = Db::open_in_memory().unwrap();
        db.with_conn(|c| {
            c.execute("INSERT INTO users (id, email, created) VALUES ('u', 'u@example.com', 0)", []).unwrap();
            for (code, status, created, link) in [
                (1, "pending", 0, Some("https://pay.payos.vn/web/x")),
                (2, "pending", 0, None),
                (3, "paid", 0, None),
                (4, "pending", 9 * 60_000, Some("https://piano.example.com/?mock_checkout=4")),
            ] {
                c.execute(
                    "INSERT INTO orders (id, user_id, order_code, plan, amount, status, payment_link, created, updated)
                     VALUES (?1, 'u', ?2, 'pro_month', 99000, ?3, ?4, ?5, ?5)",
                    params![format!("o{code}"), code, status, link, created],
                )
                .unwrap();
            }
            let now = 10 * 60_000 + 1;
            let stale = stale_pending_orders(c, now - ORDER_TTL_MS).unwrap();
            assert_eq!(stale, vec![(1, true), (2, false)]);
            assert!(cancel_order(c, 2, now).unwrap());
            assert!(!cancel_order(c, 3, now).unwrap(), "đơn đã thanh toán không bị huỷ");
            // Tiền về sau khi huỷ vẫn được ghi nhận — lần đầu mới gửi biên nhận, webhook lặp lại thì không.
            assert!(matches!(apply_successful_payment(c, 2, None, now).unwrap(), Some((Some(_), _, true))));
            assert!(matches!(apply_successful_payment(c, 2, None, now).unwrap(), Some((Some(_), _, false))));
            let (email, _, plan, amount, paid_at, expires) = receipt_row(c, 2).unwrap().expect("đơn đã thanh toán");
            assert_eq!((email.as_str(), plan.as_str(), amount, paid_at), ("u@example.com", "pro_month", 99000, Some(now)));
            assert!(expires.is_some_and(|e| e > now), "đã cấp Pro");
            assert!(receipt_row(c, 1).unwrap().is_none(), "đơn chưa thanh toán không có biên nhận");
            let st: String = c.query_row("SELECT status FROM orders WHERE order_code = 2", [], |r| r.get(0)).unwrap();
            assert_eq!(st, "paid");
        });
    }
}
