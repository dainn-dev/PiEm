//! Thanh toán Việt Nam (PayOS / VietQR) và quản lý đơn hàng (L3).
//!
//! Luồng:
//! 1. Client gọi `POST /api/billing/checkout` { plan: "pro_month" | "pro_year" | "pro_lifetime" }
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
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CheckoutResponse {
    pub order_code: i64,
    pub checkout_url: String,
    pub qr_code: Option<String>,
    pub amount: i64,
    pub description: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OrderSummary {
    pub order_code: i64,
    pub plan: String,
    pub amount: i64,
    pub status: String,
    pub created: i64,
    pub paid_at: Option<i64>,
}

/// Thông tin giá và số ngày cộng thêm của gói.
pub fn plan_details(plan: &str) -> Option<(i64, &'static str, Option<i64>)> {
    match plan {
        "pro_month" => Some((99_000, "PiEm Pro 1 thang", Some(30))),
        "pro_year" => Some((699_000, "PiEm Pro 1 nam", Some(365))),
        "pro_lifetime" => Some((1_490_000, "PiEm Pro Tron Doi", None)),
        _ => None,
    }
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
    let (amount, desc, _) = plan_details(&req.plan).ok_or_else(|| ApiError::bad_request("Gói không hợp lệ"))?;

    let now = state.now();
    let order_id = format!("ord_{}", uuid::Uuid::new_v4().simple());
    let uid = user.id.clone();
    let email = user.email.clone();
    let plan = req.plan.clone();

    let order_code = state
        .db
        .call(move |c| {
            let code = generate_order_code(c, now)?;
            c.execute(
                "INSERT INTO orders (id, user_id, email, order_code, plan, amount, currency, status, provider, created, updated)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'VND', 'pending', 'payos', ?7, ?7)",
                params![order_id, uid, email, code, plan, amount, now],
            )?;
            Ok(code)
        })
        .await?;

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
                description: desc.to_string(),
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
        description: desc.to_string(),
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
                "SELECT order_code, plan, amount, status, created, paid_at FROM orders WHERE order_code = ?1 AND user_id = ?2",
                params![order_code, uid],
                |r| {
                    Ok(OrderSummary {
                        order_code: r.get(0)?,
                        plan: r.get(1)?,
                        amount: r.get(2)?,
                        status: r.get(3)?,
                        created: r.get(4)?,
                        paid_at: r.get(5)?,
                    })
                },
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
            let mut stmt = c.prepare(
                "SELECT order_code, plan, amount, status, created, paid_at FROM orders WHERE user_id = ?1 ORDER BY created DESC LIMIT 50",
            )?;
            let rows = stmt.query_map([&uid], |r| {
                Ok(OrderSummary {
                    order_code: r.get(0)?,
                    plan: r.get(1)?,
                    amount: r.get(2)?,
                    status: r.get(3)?,
                    created: r.get(4)?,
                    paid_at: r.get(5)?,
                })
            })?;
            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
        .await?;
    Ok(Json(orders))
}

/// Hàm áp dụng thanh toán thành công vào đơn hàng và cấp quyền Pro (Idempotent).
/// Trả `None` nếu không có đơn; `Some((None, plan))` nếu đơn thuộc tài khoản đã xoá (ghi nhận tiền, không cấp Pro).
pub fn apply_successful_payment(
    c: &Connection,
    order_code: i64,
    provider_order_id: Option<&str>,
    now: i64,
) -> rusqlite::Result<Option<(Option<String>, String)>> {
    let row: Option<(Option<String>, String, String, Option<i64>)> = c
        .query_row(
            "SELECT user_id, plan, status, paid_at FROM orders WHERE order_code = ?1",
            [order_code],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;

    let Some((user_id, plan, status, _)) = row else {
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
        return Ok(Some((None, plan)));
    };

    // Idempotent: nếu đã thanh toán rồi thì không làm gì thêm
    if status == "paid" {
        return Ok(Some((Some(user_id), plan)));
    }

    // Cập nhật trạng thái đơn hàng
    c.execute(
        "UPDATE orders SET status = 'paid', provider_order_id = ?1, paid_at = ?2, updated = ?2 WHERE order_code = ?3",
        params![provider_order_id, now, order_code],
    )?;

    // Tính ngày hết hạn gói Pro
    let (_, _, days) = plan_details(&plan).unwrap_or((0, "", Some(30)));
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

    Ok(Some((Some(user_id), plan)))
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
    if res.is_none() {
        eprintln!("PayOS webhook: không có đơn {order_code} (bỏ qua)");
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

    if res.is_none() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Không tìm thấy đơn hàng"));
    }

    Ok(Json(json!({ "success": true, "orderCode": order_code, "status": "paid" })))
}

/// Hoàn tiền một đơn đã thanh toán (idempotent): đánh dấu `refunded`, thu lại thời hạn Pro của đơn đó nếu Pro đang đến
/// từ thanh toán — gói tháng / năm trừ số ngày của gói (không lùi quá hiện tại), trọn đời thì kết thúc ngay (trừ khi còn
/// đơn trọn đời khác đã thanh toán). Trả `None` nếu không có đơn; `Some(false)` nếu đơn không ở trạng thái hoàn được.
pub fn refund_order(c: &Connection, order_code: i64, note: Option<&str>, now: i64) -> rusqlite::Result<Option<bool>> {
    let row: Option<(Option<String>, String, String)> = c
        .query_row("SELECT user_id, plan, status FROM orders WHERE order_code = ?1", [order_code], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?;
    let Some((user_id, plan, status)) = row else { return Ok(None) };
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
    let ent: Option<(Option<i64>, Option<String>)> = c
        .query_row("SELECT expires, source FROM entitlements WHERE user_id = ?1", [&uid], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let Some((expires, Some(source))) = ent else { return Ok(Some(true)) };
    if source != "payos" {
        return Ok(Some(true));
    }
    let new_expires = match (plan_details(&plan).and_then(|p| p.2), expires) {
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
        (Some(days), Some(e)) => Some((e - days * 86_400_000).max(now)),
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
