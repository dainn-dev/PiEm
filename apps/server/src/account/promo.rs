//! Mã khuyến mãi (soạn trong Strapi, đồng bộ qua bản phát hành — xem `content.rs`) và cách tính giá khi mua.
//!
//! Loại mã (`promo_codes.kind`):
//! - `days` (mặc định, mã cũ): tặng N ngày Pro / Pro trọn đời — chỉ dùng ở `POST /api/license/redeem`; gửi lúc mua →
//!   `promo_redeem_only`.
//! - `percent` (1–90 %) / `amount` (số đồng): giảm giá khi mua; số tiền phải trả không dưới [`MIN_AMOUNT`] (PayOS).
//! - `bonus`: mua gói có thời hạn (tháng / năm) được cộng thêm N ngày; không áp cho gói trọn đời. Gửi tới
//!   `/api/license/redeem` → `promo_checkout_only`.
//!
//! Điều kiện (đều tuỳ chọn): `plans` (gói được áp), `first_purchase_only` (tài khoản chưa có đơn đã thanh toán / đã
//! hoàn), `starts_at`, `expires_at`, `max_uses` (0 = không giới hạn), mỗi tài khoản một lần.
//!
//! **Không cộng dồn với flash sale**: khi bảng giá đang sale (`billing::Prices::sale_amount`), mã giảm giá chỉ được áp
//! nếu cho giá thấp hơn giá sale — giá tốt hơn cho khách thắng; ngược lại đơn tính giá sale, mã không bị tính lượt
//! (`code.applied = false`). Mã `bonus` không đổi giá nên luôn áp được (kể cả khi đang sale).
//!
//! Lượt dùng của mã mua hàng chỉ được tính khi đơn **đã thanh toán** ([`record_redemption`], gọi trong
//! `billing::apply_successful_payment`, idempotent). Lúc đó chỉ kiểm tra lỏng (mã còn tồn tại) — không bao giờ làm
//! hỏng một đơn đã trả tiền; vì vậy `used_count` có thể vượt `max_uses` một chút khi nhiều người thanh toán cùng lúc.

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde_json::json;

use super::billing::{MIN_AMOUNT, Prices, SaleInfo};
use super::error::ApiError;

/// Các gói bán được.
pub const PLAN_IDS: [&str; 3] = ["pro_month", "pro_year", "pro_lifetime"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Days,
    Percent,
    Amount,
    Bonus,
}

impl Kind {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "days" => Some(Self::Days),
            "percent" => Some(Self::Percent),
            "amount" => Some(Self::Amount),
            "bonus" => Some(Self::Bonus),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Days => "days",
            Self::Percent => "percent",
            Self::Amount => "amount",
            Self::Bonus => "bonus",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Promo {
    pub code: String,
    pub kind: Kind,
    /// Mã `days`: số ngày Pro (None = trọn đời).
    pub days: Option<i64>,
    /// `percent`: % giảm · `amount`: số đồng giảm · `bonus`: số ngày tặng thêm. `days`: 0.
    pub value: i64,
    /// Gói được áp (None = mọi gói; mã `bonus` không bao giờ áp cho trọn đời).
    pub plans: Option<Vec<String>>,
    pub first_purchase_only: bool,
    pub max_uses: i64,
    pub used_count: i64,
    pub expires_at: Option<i64>,
    pub starts_at: Option<i64>,
}

impl Promo {
    /// Gói mã này áp được khi mua.
    pub fn allowed_plans(&self) -> Vec<String> {
        PLAN_IDS
            .iter()
            .filter(|p| self.plans.as_ref().is_none_or(|l| l.iter().any(|x| x == *p)))
            .filter(|p| !(self.kind == Kind::Bonus && **p == "pro_lifetime"))
            .map(|p| p.to_string())
            .collect()
    }

    /// Số đồng mã giảm trên giá `original` (đã chặn để còn trả ít nhất [`MIN_AMOUNT`]).
    pub fn discount_on(&self, original: i64) -> i64 {
        let off = match self.kind {
            Kind::Percent => (original * self.value + 50) / 100,
            Kind::Amount => self.value,
            Kind::Days | Kind::Bonus => 0,
        };
        off.min(original - MIN_AMOUNT).max(0)
    }
}

/// Chuẩn hoá mã người dùng nhập (bỏ khoảng trắng, chữ hoa).
pub fn normalize(code: &str) -> String {
    code.trim().to_uppercase()
}

/// Danh sách gói lưu trong cột `plans` ("pro_month,pro_year"; NULL / rỗng = mọi gói).
pub fn parse_plans(s: Option<&str>) -> Option<Vec<String>> {
    let list: Vec<String> = s?.split(',').map(str::trim).filter(|p| !p.is_empty()).map(String::from).collect();
    (!list.is_empty()).then_some(list)
}

pub fn load(c: &Connection, code: &str) -> rusqlite::Result<Option<Promo>> {
    c.query_row(
        "SELECT code, kind, days, value, plans, first_purchase_only, max_uses, used_count, expires_at, starts_at
         FROM promo_codes WHERE code = ?1",
        [code],
        |r| {
            let kind: String = r.get(1)?;
            let plans: Option<String> = r.get(4)?;
            Ok(Promo {
                code: r.get(0)?,
                kind: Kind::parse(&kind).unwrap_or(Kind::Days),
                days: r.get(2)?,
                value: r.get::<_, Option<i64>>(3)?.unwrap_or(0),
                plans: parse_plans(plans.as_deref()),
                first_purchase_only: r.get::<_, i64>(5)? != 0,
                max_uses: r.get(6)?,
                used_count: r.get(7)?,
                expires_at: r.get(8)?,
                starts_at: r.get(9)?,
            })
        },
    )
    .optional()
}

#[derive(Debug, PartialEq)]
pub enum PromoError {
    NotFound,
    /// Hết hạn lúc (ms).
    Expired(i64),
    /// Bắt đầu lúc (ms).
    NotStarted(i64),
    UsedUp,
    AlreadyUsed,
    /// Gói được áp.
    WrongPlan(Vec<String>),
    FirstPurchaseOnly,
    /// Mã tặng ngày gửi lúc mua.
    RedeemOnly,
    /// Mã giảm giá / tặng thêm gửi tới đổi mã.
    CheckoutOnly,
}

fn plan_name_vi(p: &str) -> &'static str {
    match p {
        "pro_month" => "gói 1 tháng",
        "pro_year" => "gói 1 năm",
        _ => "gói trọn đời",
    }
}

/// Lỗi mã khuyến mãi: `code` máy đọc (`promo_not_found` | `promo_expired` + `expiredAt` | `promo_not_started` +
/// `startsAt` | `promo_used_up` | `promo_already_used` | `promo_wrong_plan` + `plans` | `promo_first_purchase_only` |
/// `promo_redeem_only` | `promo_checkout_only`) để app hiện câu theo ngôn ngữ; câu tiếng Việt dành cho app cũ.
pub fn promo_error(e: PromoError) -> ApiError {
    use super::mail_templates::vn_time;
    match e {
        PromoError::NotFound => {
            ApiError::bad_request("Mã khuyến mãi không đúng. Hãy kiểm tra lại từng ký tự (không phân biệt chữ hoa / thường).")
                .coded("promo_not_found")
        }
        PromoError::Expired(at) => {
            ApiError::bad_request(format!("Mã khuyến mãi này đã hết hạn từ ngày {}.", vn_time(at, false)))
                .coded("promo_expired")
                .with("expiredAt", json!(at))
        }
        PromoError::NotStarted(at) => {
            ApiError::bad_request(format!("Mã khuyến mãi này bắt đầu áp dụng từ {}.", vn_time(at, true)))
                .coded("promo_not_started")
                .with("startsAt", json!(at))
        }
        PromoError::UsedUp => ApiError::bad_request("Mã khuyến mãi này đã hết lượt sử dụng.").coded("promo_used_up"),
        PromoError::AlreadyUsed => {
            ApiError::bad_request("Tài khoản của bạn đã dùng mã này rồi — mỗi tài khoản chỉ dùng được một lần.")
                .coded("promo_already_used")
        }
        PromoError::WrongPlan(plans) => {
            let names: Vec<&str> = plans.iter().map(|p| plan_name_vi(p)).collect();
            ApiError::bad_request(format!("Mã khuyến mãi này chỉ áp dụng cho {}.", names.join(", ")))
                .coded("promo_wrong_plan")
                .with("plans", json!(plans))
        }
        PromoError::FirstPurchaseOnly => {
            ApiError::bad_request("Mã khuyến mãi này chỉ dành cho lần mua đầu tiên.").coded("promo_first_purchase_only")
        }
        PromoError::RedeemOnly => {
            ApiError::bad_request("Đây là mã tặng ngày Pro — đổi ở ô mã ưu đãi, không cần thanh toán.")
                .coded("promo_redeem_only")
        }
        PromoError::CheckoutOnly => {
            ApiError::bad_request("Mã này được áp dụng khi thanh toán — hãy chọn gói rồi thanh toán kèm mã.")
                .coded("promo_checkout_only")
        }
    }
}

/// Tài khoản đã có đơn thanh toán (kể cả đã hoàn tiền) — dùng cho điều kiện "lần mua đầu".
pub fn has_paid_order(c: &Connection, uid: &str) -> rusqlite::Result<bool> {
    Ok(c
        .query_row("SELECT 1 FROM orders WHERE user_id = ?1 AND status IN ('paid', 'refunded') LIMIT 1", [uid], |_| Ok(()))
        .optional()?
        .is_some())
}

fn already_used(c: &Connection, code: &str, uid: &str) -> rusqlite::Result<bool> {
    Ok(c
        .query_row("SELECT 1 FROM promo_redemptions WHERE code = ?1 AND user_id = ?2", params![code, uid], |_| Ok(()))
        .optional()?
        .is_some())
}

/// Điều kiện chung của đổi mã và mua: đã bắt đầu, chưa hết hạn, còn lượt, tài khoản chưa dùng mã.
pub fn check_common(c: &Connection, p: &Promo, uid: &str, now: i64) -> rusqlite::Result<Result<(), PromoError>> {
    if let Some(at) = p.starts_at
        && now < at
    {
        return Ok(Err(PromoError::NotStarted(at)));
    }
    if let Some(exp) = p.expires_at
        && now >= exp
    {
        return Ok(Err(PromoError::Expired(exp)));
    }
    if p.max_uses > 0 && p.used_count >= p.max_uses {
        return Ok(Err(PromoError::UsedUp));
    }
    if already_used(c, &p.code, uid)? {
        return Ok(Err(PromoError::AlreadyUsed));
    }
    Ok(Ok(()))
}

/// Mã gửi kèm khi mua gói `plan`: đúng loại, điều kiện chung, đúng gói, lần mua đầu.
pub fn check_for_checkout(c: &Connection, p: &Promo, uid: &str, plan: &str, now: i64) -> rusqlite::Result<Result<(), PromoError>> {
    if p.kind == Kind::Days {
        return Ok(Err(PromoError::RedeemOnly));
    }
    if let Err(e) = check_common(c, p, uid, now)? {
        return Ok(Err(e));
    }
    let allowed = p.allowed_plans();
    if !allowed.iter().any(|x| x == plan) {
        return Ok(Err(PromoError::WrongPlan(allowed)));
    }
    if p.first_purchase_only && has_paid_order(c, uid)? {
        return Ok(Err(PromoError::FirstPurchaseOnly));
    }
    Ok(Ok(()))
}

/// Mã đã kiểm tra, trong báo giá.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CodeInfo {
    pub code: String,
    pub kind: Kind,
    /// % · đồng · ngày, theo `kind`.
    pub value: i64,
    /// false = mã hợp lệ nhưng không được áp vì giá sale đang tốt hơn (không cộng dồn).
    pub applied: bool,
}

/// Báo giá một gói (`POST /api/billing/quote`, và giá thật khi tạo đơn).
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Quote {
    pub plan: String,
    /// Số tiền phải trả.
    pub amount: i64,
    /// Giá thường của gói (bảng giá CMS).
    pub original: i64,
    /// Số đồng mã giảm so với giá thường (0 nếu không có mã / mã không được áp).
    pub discount: i64,
    /// Số ngày tặng thêm (mã `bonus`).
    pub bonus_days: i64,
    /// Flash sale đang áp cho đơn (None nếu không sale hoặc mã giảm giá cho giá tốt hơn).
    pub sale: Option<SaleInfo>,
    pub code: Option<CodeInfo>,
}

impl Quote {
    /// Mã được ghi vào đơn (đã áp).
    pub fn applied_code(&self) -> Option<&str> {
        self.code.as_ref().filter(|c| c.applied).map(|c| c.code.as_str())
    }
}

/// Tính giá gói `plan` lúc `now` với flash sale đang chạy và mã `promo` (đã kiểm tra điều kiện). Mã giảm giá và sale
/// không cộng dồn: lấy giá thấp hơn (bằng nhau → giá sale, mã không bị tính lượt). None = gói không hợp lệ.
pub fn quote(prices: &Prices, plan: &str, promo: Option<&Promo>, now: i64) -> Option<Quote> {
    let original = prices.amount(plan)?;
    let sale_amount = prices.sale_amount(plan, now);
    let mut q = Quote {
        plan: plan.to_string(),
        amount: sale_amount.unwrap_or(original),
        original,
        discount: 0,
        bonus_days: 0,
        sale: sale_amount.map(|_| prices.sale_info()),
        code: None,
    };
    if let Some(p) = promo {
        let applied = match p.kind {
            Kind::Percent | Kind::Amount => {
                let off = p.discount_on(original);
                let coded = original - off;
                if off > 0 && coded < q.amount {
                    q.amount = coded;
                    q.discount = off;
                    q.sale = None;
                    true
                } else {
                    false
                }
            }
            Kind::Bonus => {
                q.bonus_days = p.value;
                true
            }
            Kind::Days => false,
        };
        q.code = Some(CodeInfo { code: p.code.clone(), kind: p.kind, value: p.value, applied });
    }
    Some(q)
}

/// Báo giá cho tài khoản `uid`: `code` (đã chuẩn hoá) được nạp + kiểm tra điều kiện. `Ok(None)` = gói không hợp lệ.
pub fn quote_for(
    c: &Connection,
    prices: &Prices,
    uid: &str,
    plan: &str,
    code: Option<&str>,
    now: i64,
) -> rusqlite::Result<Result<Option<Quote>, PromoError>> {
    if prices.amount(plan).is_none() {
        return Ok(Ok(None));
    }
    let promo = match code {
        None => None,
        Some(code) => {
            let Some(p) = load(c, code)? else { return Ok(Err(PromoError::NotFound)) };
            if let Err(e) = check_for_checkout(c, &p, uid, plan, now)? {
                return Ok(Err(e));
            }
            Some(p)
        }
    };
    Ok(Ok(quote(prices, plan, promo.as_ref(), now)))
}

/// Ghi một lượt dùng mã cho đơn vừa thanh toán (gọi trong transaction của `apply_successful_payment`). Idempotent:
/// tài khoản đã có lượt với mã này (đơn khác cùng mã cũng được trả) → không đếm thêm. Mã không còn → bỏ qua (không
/// làm hỏng đơn đã trả tiền). Trả true nếu vừa đếm.
pub fn record_redemption(c: &Connection, code: &str, uid: &str, order_code: i64, now: i64) -> rusqlite::Result<bool> {
    let exists = c.query_row("SELECT 1 FROM promo_codes WHERE code = ?1", [code], |_| Ok(())).optional()?.is_some();
    if !exists {
        return Ok(false);
    }
    let n = c.execute(
        "INSERT OR IGNORE INTO promo_redemptions (code, user_id, redeemed_at, order_code) VALUES (?1, ?2, ?3, ?4)",
        params![code, uid, now, order_code],
    )?;
    if n > 0 {
        c.execute("UPDATE promo_codes SET used_count = used_count + 1 WHERE code = ?1", [code])?;
    }
    Ok(n > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::billing::DEFAULT_PRICES;

    fn promo(kind: Kind, value: i64) -> Promo {
        Promo {
            code: "X".into(),
            kind,
            days: None,
            value,
            plans: None,
            first_purchase_only: false,
            max_uses: 0,
            used_count: 0,
            expires_at: None,
            starts_at: None,
        }
    }

    #[test]
    fn percent_amount_and_bonus_math() {
        let p = DEFAULT_PRICES;
        let q = quote(&p, "pro_year", Some(&promo(Kind::Percent, 25)), 0).unwrap();
        assert_eq!((q.amount, q.original, q.discount, q.bonus_days), (299_250, 399_000, 99_750, 0));
        assert!(q.code.as_ref().unwrap().applied);
        let q = quote(&p, "pro_month", Some(&promo(Kind::Amount, 20_000)), 0).unwrap();
        assert_eq!((q.amount, q.discount), (79_000, 20_000));
        let q = quote(&p, "pro_year", Some(&promo(Kind::Bonus, 90)), 0).unwrap();
        assert_eq!((q.amount, q.discount, q.bonus_days), (399_000, 0, 90));
        assert_eq!(q.applied_code(), Some("X"));
        // Không có mã.
        let q = quote(&p, "pro_lifetime", None, 0).unwrap();
        assert_eq!((q.amount, q.original, q.code), (999_000, 999_000, None));
        assert!(quote(&p, "pro_week", None, 0).is_none());
    }

    #[test]
    fn never_below_payos_minimum() {
        let p = DEFAULT_PRICES;
        let q = quote(&p, "pro_month", Some(&promo(Kind::Amount, 500_000)), 0).unwrap();
        assert_eq!((q.amount, q.discount), (MIN_AMOUNT, 99_000 - MIN_AMOUNT));
        let q = quote(&p, "pro_month", Some(&promo(Kind::Percent, 90)), 0).unwrap();
        assert_eq!(q.amount, 9_900);
        let mut cheap = DEFAULT_PRICES;
        cheap.pro_month = MIN_AMOUNT;
        let q = quote(&cheap, "pro_month", Some(&promo(Kind::Percent, 50)), 0).unwrap();
        assert_eq!((q.amount, q.discount), (MIN_AMOUNT, 0));
        assert!(!q.code.unwrap().applied, "không giảm được gì → không tính lượt");
    }

    #[test]
    fn sale_and_code_do_not_stack_better_price_wins() {
        let mut p = DEFAULT_PRICES;
        p.sale_percent = Some(30);
        p.sale_label = Some("Black Friday".into());
        p.sale_ends_at = Some(1_000);
        // Sale 30 % (69.300 đ) tốt hơn mã 10 % → giá sale, mã không áp.
        let q = quote(&p, "pro_month", Some(&promo(Kind::Percent, 10)), 0).unwrap();
        assert_eq!((q.amount, q.discount), (69_300, 0));
        assert_eq!(q.sale.as_ref().unwrap().label.as_deref(), Some("Black Friday"));
        assert_eq!(q.applied_code(), None);
        // Mã 50 % tốt hơn → giá theo mã trên giá thường, sale không áp.
        let q = quote(&p, "pro_month", Some(&promo(Kind::Percent, 50)), 0).unwrap();
        assert_eq!((q.amount, q.discount, q.sale.is_none()), (49_500, 49_500, true));
        // Mã tặng ngày cộng được với sale.
        let q = quote(&p, "pro_year", Some(&promo(Kind::Bonus, 30)), 0).unwrap();
        assert_eq!((q.amount, q.bonus_days), (279_300, 30));
        // Hết sale.
        let q = quote(&p, "pro_month", None, 1_000).unwrap();
        assert_eq!((q.amount, q.sale), (99_000, None));
    }

    #[test]
    fn allowed_plans_exclude_lifetime_for_bonus() {
        let mut b = promo(Kind::Bonus, 30);
        assert_eq!(b.allowed_plans(), vec!["pro_month", "pro_year"]);
        b.plans = Some(vec!["pro_year".into(), "pro_lifetime".into()]);
        assert_eq!(b.allowed_plans(), vec!["pro_year"]);
        let mut d = promo(Kind::Percent, 10);
        d.plans = parse_plans(Some(" pro_lifetime , "));
        assert_eq!(d.allowed_plans(), vec!["pro_lifetime"]);
        assert_eq!(parse_plans(Some("")), None);
    }
}
