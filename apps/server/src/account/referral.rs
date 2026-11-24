//! Giới thiệu bạn bè: mỗi tài khoản có một mã giới thiệu ngắn (tạo lần đầu hỏi), link `PIEM_PUBLIC_URL/?ref=MÃ`.
//!
//! | | |
//! |---|---|
//! | `GET /api/me/referral` | `{ code, link, invited, rewarded, rewardDays, earnedDays, yearlyCap }` |
//!
//! - Web lưu `?ref=` (lần chạm đầu, 60 ngày) và gửi kèm `ref` khi đăng ký / đăng nhập: `POST /api/auth/email`,
//!   `/api/auth/signup` (lưu vào mã email đang chờ, để link trong thư mở ở trình duyệt khác vẫn tính), `/api/auth/email/verify`,
//!   `/api/auth/google`. Chỉ ghi nhận khi tài khoản **vừa được tạo** trong lần đó ([`record_signup`]), không tự giới thiệu
//!   mình, mỗi tài khoản một người giới thiệu.
//! - Thưởng ([`on_paid`], gọi từ `billing::apply_successful_payment` trong cùng transaction): đơn Pro thanh toán **đầu
//!   tiên** của người được giới thiệu → cả hai được cộng [`REWARD_DAYS`] ngày Pro (cộng nối vào hạn Pro / dùng thử còn
//!   lại; Pro trọn đời không cộng gì). Một lượt giới thiệu chỉ xét thưởng một lần (`rewarded_at`), webhook gửi lại không
//!   cộng trùng. Người giới thiệu nhận tối đa [`YEARLY_CAP`] lần thưởng trong 365 ngày; vượt thì người được giới thiệu
//!   vẫn được thưởng, người giới thiệu chỉ nhận tin cảm ơn.

use axum::Json;
use axum::extract::State;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use super::AccountState;
use super::auth::AuthUser;
use super::error::ApiResult;
use super::util::random_bytes;

/// Số ngày Pro mỗi bên được cộng khi người được giới thiệu mua Pro lần đầu.
pub const REWARD_DAYS: i64 = 30;
/// Số lần thưởng tối đa của một người giới thiệu trong 365 ngày.
pub const YEARLY_CAP: i64 = 12;

const DAY_MS: i64 = 86_400_000;
const CODE_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LEN: usize = 8;

fn random_code() -> String {
    random_bytes::<CODE_LEN>().iter().map(|b| CODE_ALPHABET[(*b as usize) % CODE_ALPHABET.len()] as char).collect()
}

/// Chuẩn hoá mã người dùng gửi lên (bỏ khoảng trắng, chữ hoa); sai dạng → None.
pub fn normalize_code(s: &str) -> Option<String> {
    let code = s.trim().to_ascii_uppercase();
    (code.len() == CODE_LEN && code.bytes().all(|b| CODE_ALPHABET.contains(&b))).then_some(code)
}

/// Mã giới thiệu của tài khoản; chưa có thì tạo.
pub fn code_for(c: &Connection, user: &str, now: i64) -> rusqlite::Result<String> {
    if let Some(code) =
        c.query_row("SELECT code FROM referral_codes WHERE user_id = ?1", [user], |r| r.get(0)).optional()?
    {
        return Ok(code);
    }
    loop {
        let code = random_code();
        if c.execute(
            "INSERT OR IGNORE INTO referral_codes (user_id, code, created) VALUES (?1, ?2, ?3)",
            params![user, code, now],
        )? > 0
        {
            return Ok(code);
        }
        // Trùng mã (hiếm) hoặc tài khoản vừa có mã ở luồng khác.
        if let Some(code) =
            c.query_row("SELECT code FROM referral_codes WHERE user_id = ?1", [user], |r| r.get(0)).optional()?
        {
            return Ok(code);
        }
    }
}

/// Mã giới thiệu lưu kèm mã email `(email, purpose)` đang chờ xác nhận.
pub fn stored_for_code(c: &Connection, email: &str, purpose: &str) -> rusqlite::Result<Option<String>> {
    Ok(c
        .query_row("SELECT referral FROM login_codes WHERE email = ?1 AND purpose = ?2", params![email, purpose], |r| r.get(0))
        .optional()?
        .flatten())
}

/// Ghi nhận tài khoản `referee` (vừa tạo) được giới thiệu bằng `code`. Người gọi chỉ gọi khi tài khoản vừa được tạo.
/// Mã không có / sai / của chính mình, hoặc đã có người giới thiệu → `false`.
pub fn record_signup(c: &Connection, referee: &str, code: Option<&str>, now: i64) -> rusqlite::Result<bool> {
    let Some(code) = code.and_then(normalize_code) else { return Ok(false) };
    let referrer: Option<String> =
        c.query_row("SELECT user_id FROM referral_codes WHERE code = ?1", [&code], |r| r.get(0)).optional()?;
    let Some(referrer) = referrer.filter(|r| r != referee) else { return Ok(false) };
    let rows = c.execute(
        "INSERT OR IGNORE INTO referrals (referee_id, referrer_id, created) VALUES (?1, ?2, ?3)",
        params![referee, referrer, now],
    )?;
    Ok(rows > 0)
}

/// Cộng `days` ngày Pro cho `user`: nối vào hạn Pro / dùng thử còn lại, hết hạn / Free thì tính từ bây giờ. Đang Pro
/// trọn đời → không đổi, trả 0; ngược lại trả `days`. Nguồn (`source`) của Pro đang còn hạn giữ nguyên (để hoàn tiền
/// đơn PayOS vẫn trừ đúng phần của đơn), còn lại ghi `referral`.
pub(crate) fn extend_pro(c: &Connection, user: &str, days: i64, now: i64) -> rusqlite::Result<i64> {
    let row: Option<(String, Option<i64>)> = c
        .query_row("SELECT plan, expires FROM entitlements WHERE user_id = ?1", [user], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let base = match &row {
        Some((plan, None)) if plan == "pro" => return Ok(0),
        Some((plan, Some(e))) if (plan == "pro" || plan == "trial") && *e > now => *e,
        _ => now,
    };
    c.execute(
        "INSERT INTO entitlements (user_id, plan, expires, trial_used, source, updated) VALUES (?1, 'pro', ?2, 1, 'referral', ?3)
         ON CONFLICT(user_id) DO UPDATE SET plan = 'pro', expires = ?2, updated = ?3,
             source = CASE WHEN entitlements.plan = 'pro' AND entitlements.expires > ?3 THEN entitlements.source ELSE 'referral' END",
        params![user, base + days * DAY_MS, now],
    )?;
    Ok(days)
}

/// Kết quả xét thưởng một lượt giới thiệu.
#[derive(Debug, PartialEq, Eq)]
pub struct Reward {
    pub referrer: Option<String>,
    pub referrer_days: i64,
    pub referee_days: i64,
    pub capped: bool,
}

/// Số lần người giới thiệu đã được cộng ngày trong 365 ngày tới `now`.
fn rewards_last_year(c: &Connection, referrer: &str, now: i64) -> rusqlite::Result<i64> {
    c.query_row(
        "SELECT COUNT(*) FROM referrals WHERE referrer_id = ?1 AND referrer_days > 0 AND rewarded_at > ?2",
        params![referrer, now - 365 * DAY_MS],
        |r| r.get(0),
    )
}

/// Đơn `order_code` của `referee` vừa chuyển sang đã thanh toán (gọi trong transaction của
/// `billing::apply_successful_payment`). Lượt giới thiệu chưa xét + đây là đơn thanh toán đầu tiên → cộng Pro cho cả
/// hai, gửi tin. Đã xét rồi / không được giới thiệu → `None` (idempotent).
pub fn on_paid(c: &Connection, referee: &str, order_code: i64, now: i64) -> rusqlite::Result<Option<Reward>> {
    let row: Option<(i64, Option<String>)> = c
        .query_row(
            "SELECT id, referrer_id FROM referrals WHERE referee_id = ?1 AND rewarded_at IS NULL",
            [referee],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((id, referrer)) = row else { return Ok(None) };
    let earlier: i64 = c.query_row(
        "SELECT COUNT(*) FROM orders WHERE user_id = ?1 AND order_code != ?2 AND status IN ('paid', 'refunded')",
        params![referee, order_code],
        |r| r.get(0),
    )?;
    // Không phải đơn đầu tiên: đóng lượt giới thiệu, không thưởng.
    if earlier > 0 {
        c.execute("UPDATE referrals SET rewarded_at = ?1, order_code = ?2 WHERE id = ?3", params![now, order_code, id])?;
        return Ok(None);
    }
    let referee_days = extend_pro(c, referee, REWARD_DAYS, now)?;
    let (referrer_days, capped) = match &referrer {
        Some(r) if rewards_last_year(c, r, now)? >= YEARLY_CAP => (0, true),
        Some(r) => (extend_pro(c, r, REWARD_DAYS, now)?, false),
        None => (0, false),
    };
    c.execute(
        "UPDATE referrals SET rewarded_at = ?1, order_code = ?2, referrer_days = ?3, referee_days = ?4 WHERE id = ?5",
        params![now, order_code, referrer_days, referee_days, id],
    )?;
    if referee_days > 0 {
        super::notify::emit(c, referee, &super::events::referral_bonus(referee_days), now)?;
    }
    if let Some(r) = &referrer {
        super::notify::emit(c, r, &super::events::referral_reward(&id.to_string(), referrer_days, capped, YEARLY_CAP), now)?;
    }
    Ok(Some(Reward { referrer, referrer_days, referee_days, capped }))
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReferralInfo {
    pub code: String,
    pub link: String,
    /// Số người đã đăng ký bằng link của mình.
    pub invited: i64,
    /// Số người trong đó đã mua Pro (đã xét thưởng).
    pub rewarded: i64,
    /// Số ngày Pro mỗi bên được cộng cho một lượt.
    pub reward_days: i64,
    /// Tổng số ngày Pro mình đã được cộng nhờ giới thiệu.
    pub earned_days: i64,
    pub yearly_cap: i64,
}

pub(crate) fn info(c: &Connection, user: &str, public_url: &str, now: i64) -> rusqlite::Result<ReferralInfo> {
    let code = code_for(c, user, now)?;
    let (invited, rewarded, earned): (i64, i64, i64) = c.query_row(
        "SELECT COUNT(*), COUNT(rewarded_at), COALESCE(SUM(referrer_days), 0) FROM referrals WHERE referrer_id = ?1",
        [user],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    Ok(ReferralInfo {
        link: format!("{public_url}/?ref={code}"),
        code,
        invited,
        rewarded,
        reward_days: REWARD_DAYS,
        earned_days: earned,
        yearly_cap: YEARLY_CAP,
    })
}

/// `GET /api/me/referral`
pub async fn get(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Json<ReferralInfo>> {
    let now = state.now();
    let base = state.cfg.public_url.clone();
    Ok(Json(state.db.call(move |c| Ok(info(c, &user.id, &base, now)?)).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::Db;

    const NOW: i64 = 1_800_000_000_000;

    fn user(c: &Connection, id: &str) {
        c.execute("INSERT INTO users (id, email, created) VALUES (?1, ?2, 0)", params![id, format!("{id}@example.com")]).unwrap();
    }

    /// Đơn `code` của `uid` đã thanh toán (như sau `apply_successful_payment`), Pro 30 ngày.
    fn paid(c: &Connection, uid: &str, code: i64) {
        c.execute(
            "INSERT INTO orders (id, user_id, order_code, plan, amount, status, created, updated, paid_at)
             VALUES (?1, ?2, ?3, 'pro_month', 99000, 'paid', ?4, ?4, ?4)",
            params![format!("o{code}"), uid, code, NOW],
        )
        .unwrap();
    }

    fn expires(c: &Connection, uid: &str) -> Option<i64> {
        c.query_row("SELECT expires FROM entitlements WHERE user_id = ?1", [uid], |r| r.get(0)).optional().unwrap().flatten()
    }

    #[test]
    fn code_is_stable_and_normalized() {
        let db = Db::open_in_memory().unwrap();
        db.with_conn(|c| {
            user(c, "a");
            let code = code_for(c, "a", NOW).unwrap();
            assert_eq!(code.len(), CODE_LEN);
            assert_eq!(code_for(c, "a", NOW + 1).unwrap(), code);
            assert_eq!(normalize_code(&format!(" {} ", code.to_lowercase())), Some(code));
            assert_eq!(normalize_code("ABC"), None);
            assert_eq!(normalize_code("ABCDEFG0"), None, "0 / O / I / 1 không có trong bảng chữ");
        });
    }

    #[test]
    fn no_self_referral_and_one_referrer() {
        let db = Db::open_in_memory().unwrap();
        db.with_conn(|c| {
            user(c, "a");
            user(c, "b");
            user(c, "x");
            let ca = code_for(c, "a", NOW).unwrap();
            let cx = code_for(c, "x", NOW).unwrap();
            assert!(!record_signup(c, "a", Some(&ca), NOW).unwrap(), "không tự giới thiệu mình");
            assert!(!record_signup(c, "b", Some("ZZZZZZZZ"), NOW).unwrap(), "mã không tồn tại");
            assert!(!record_signup(c, "b", None, NOW).unwrap());
            assert!(record_signup(c, "b", Some(&ca.to_lowercase()), NOW).unwrap());
            assert!(!record_signup(c, "b", Some(&cx), NOW).unwrap(), "mỗi tài khoản một người giới thiệu");
            let info = info(c, "a", "https://piano.example.com", NOW).unwrap();
            assert_eq!((info.invited, info.rewarded), (1, 0));
            assert_eq!(info.link, format!("https://piano.example.com/?ref={ca}"));
        });
    }

    #[test]
    fn reward_is_idempotent_and_only_on_first_order() {
        let db = Db::open_in_memory().unwrap();
        db.with_conn(|c| {
            user(c, "a");
            user(c, "b");
            let ca = code_for(c, "a", NOW).unwrap();
            record_signup(c, "b", Some(&ca), NOW).unwrap();
            // b vừa mua 30 ngày; a đang Pro còn 10 ngày.
            paid(c, "b", 1);
            extend_pro(c, "b", 30, NOW).unwrap();
            extend_pro(c, "a", 10, NOW).unwrap();
            let r = on_paid(c, "b", 1, NOW).unwrap().expect("được thưởng");
            assert_eq!(r, Reward { referrer: Some("a".into()), referrer_days: 30, referee_days: 30, capped: false });
            assert_eq!(expires(c, "b"), Some(NOW + 60 * DAY_MS));
            assert_eq!(expires(c, "a"), Some(NOW + 40 * DAY_MS));
            // Webhook gửi lại / đơn thứ hai: không cộng nữa.
            assert_eq!(on_paid(c, "b", 1, NOW).unwrap(), None);
            paid(c, "b", 2);
            assert_eq!(on_paid(c, "b", 2, NOW).unwrap(), None);
            assert_eq!(expires(c, "a"), Some(NOW + 40 * DAY_MS));
            let n: i64 = c.query_row("SELECT COUNT(*) FROM notifications WHERE kind = 'plan_referral'", [], |r| r.get(0)).unwrap();
            assert_eq!(n, 2, "một tin cho mỗi bên");
            let info = info(c, "a", "https://x", NOW).unwrap();
            assert_eq!((info.invited, info.rewarded, info.earned_days), (1, 1, 30));
        });
    }

    #[test]
    fn lifetime_gets_nothing_and_not_first_order_closes() {
        let db = Db::open_in_memory().unwrap();
        db.with_conn(|c| {
            user(c, "a");
            user(c, "b");
            user(c, "d");
            c.execute("INSERT INTO entitlements (user_id, plan, expires, trial_used, source, updated) VALUES ('a', 'pro', NULL, 1, 'payos', 0)", []).unwrap();
            let ca = code_for(c, "a", NOW).unwrap();
            record_signup(c, "b", Some(&ca), NOW).unwrap();
            paid(c, "b", 1);
            let r = on_paid(c, "b", 1, NOW).unwrap().unwrap();
            assert_eq!((r.referrer_days, r.referee_days), (0, 30));
            assert_eq!(expires(c, "a"), None, "Pro trọn đời giữ nguyên");
            // d đã có đơn thanh toán trước khi lượt giới thiệu được xét → không thưởng.
            record_signup(c, "d", Some(&ca), NOW).unwrap();
            paid(c, "d", 5);
            paid(c, "d", 6);
            assert_eq!(on_paid(c, "d", 6, NOW).unwrap(), None);
            assert_eq!(expires(c, "d"), None);
        });
    }

    #[test]
    fn referrer_rewards_are_capped_per_year() {
        let db = Db::open_in_memory().unwrap();
        db.with_conn(|c| {
            user(c, "a");
            let ca = code_for(c, "a", NOW).unwrap();
            for i in 0..=YEARLY_CAP {
                let b = format!("b{i}");
                user(c, &b);
                assert!(record_signup(c, &b, Some(&ca), NOW).unwrap());
                paid(c, &b, 100 + i);
                let r = on_paid(c, &b, 100 + i, NOW + i).unwrap().unwrap();
                assert_eq!(r.referee_days, REWARD_DAYS, "người được giới thiệu luôn được thưởng");
                if i < YEARLY_CAP {
                    assert_eq!((r.referrer_days, r.capped), (REWARD_DAYS, false));
                } else {
                    assert_eq!((r.referrer_days, r.capped), (0, true));
                }
            }
            assert_eq!(expires(c, "a"), Some(NOW + YEARLY_CAP * REWARD_DAYS * DAY_MS));
            // Một năm sau: lượt cũ hết tính.
            let later = NOW + 366 * DAY_MS;
            user(c, "late");
            record_signup(c, "late", Some(&ca), later).unwrap();
            paid(c, "late", 999);
            assert_eq!(on_paid(c, "late", 999, later).unwrap().unwrap().referrer_days, REWARD_DAYS);
        });
    }
}
