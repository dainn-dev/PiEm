//! Quyền dùng (gói Free / dùng thử / Pro) theo tài khoản — nguồn duy nhất để quyết định phát gói nội dung Pro.
//!
//! | | |
//! |---|---|
//! | `GET  /api/license` | `{ plan, expires, trialUsed, enforced, trialDays, features, token, omrPagesUsed, omrPagesLimit, omrPagesResets }` (`enforced` = false khi `PIEM_CONTENT_OPEN=1`) |
//! | `POST /api/license/trial` | dùng thử `PIEM_TRIAL_DAYS` ngày (mặc định 14), một lần mỗi tài khoản → như GET; đã dùng / đang Pro → 409 |
//!
//! Cấp Pro thủ công: `piem-server grant <email> pro [số ngày]` (bỏ số ngày = không hết hạn), `… grant <email> free` thu
//! hồi. Thanh toán (L3 / L4 trong PLAN.md) sẽ ghi cùng bảng `entitlements`.
//!
//! Giới hạn theo gói (PLAN.md, Phần 2; chỉ áp khi [`enforced`]): Sáng tác chỉ dành cho Pro / dùng thử — lưu bài
//! (`PUT /api/pieces/{id}`), tạo link chia sẻ, mời sửa chung → Free 403 `code: "pro_required"` ([`require_pro`]);
//! trang OMR mỗi tháng (`quota.rs`). `omrPagesUsed` = số trang đã dùng tháng này (giờ VN),
//! `omrPagesLimit` = hạn mức (null khi không áp gói = không giới hạn), `omrPagesResets` = lúc về 0 (ms).

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use super::AccountState;
use super::auth::AuthUser;
use super::error::{ApiError, ApiResult};
use super::util::normalize_email;

/// Có áp giới hạn gói Free / Pro không (false khi `PIEM_CONTENT_OPEN=1`: bản xem trước, mở hết).
pub fn enforced(state: &AccountState) -> bool {
    !state.cfg.content_open
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LicenseInfo {
    pub plan: &'static str,
    pub expires: Option<i64>,
    pub trial_used: bool,
    pub enforced: bool,
    pub trial_days: i64,
    pub features: Vec<&'static str>,
    pub token: String,
    /// Trang OMR đã dùng tháng này.
    pub omr_pages_used: i64,
    /// Hạn mức trang OMR tháng này; None = không giới hạn (khi không áp gói).
    pub omr_pages_limit: Option<i64>,
    /// Lúc hạn mức OMR về 0 (ms).
    pub omr_pages_resets: i64,
}

pub fn plan_features(plan: &str) -> Vec<&'static str> {
    match plan {
        "pro" | "trial" => vec!["learn.pro", "compose", "compose.multiPart", "omr.pro", "sync"],
        _ => vec![],
    }
}

struct Row {
    plan: String,
    expires: Option<i64>,
    trial_used: bool,
}

/// Khoá của email trong `trial_history`: SHA-256 của email đã chuẩn hoá (không giữ email thật sau khi xoá tài khoản).
pub(crate) fn trial_email_hash(email: &str) -> Vec<u8> {
    let e = normalize_email(email).unwrap_or_else(|| email.trim().to_lowercase());
    super::util::sha256(format!("trial:{e}").as_bytes())
}

/// Email của tài khoản đã từng dùng thử (kể cả ở tài khoản đã xoá cùng email).
fn email_used_trial(c: &Connection, user: &str) -> rusqlite::Result<bool> {
    let email: Option<String> = c.query_row("SELECT email FROM users WHERE id = ?1", [user], |r| r.get(0)).optional()?;
    let Some(email) = email else { return Ok(false) };
    Ok(c
        .query_row("SELECT 1 FROM trial_history WHERE email_hash = ?1", [trial_email_hash(&email)], |_| Ok(()))
        .optional()?
        .is_some())
}

fn row(c: &Connection, user: &str) -> rusqlite::Result<Option<Row>> {
    c.query_row("SELECT plan, expires, trial_used FROM entitlements WHERE user_id = ?1", [user], |r| {
        Ok(Row { plan: r.get(0)?, expires: r.get(1)?, trial_used: r.get::<_, i64>(2)? != 0 })
    })
    .optional()
}

/// Gói đang còn hiệu lực của tài khoản: Some("pro" | "trial"), None = Free.
pub fn active_plan(c: &Connection, user: &str, now: i64) -> rusqlite::Result<Option<&'static str>> {
    Ok(row(c, user)?.and_then(|r| {
        let live = r.expires.is_none_or(|e| e > now);
        match r.plan.as_str() {
            "pro" if live => Some("pro"),
            "trial" if live => Some("trial"),
            _ => None,
        }
    }))
}

/// Tính năng chỉ dành cho Pro / dùng thử: tài khoản Free (khi [`enforced`]) → 403 `{ error: msg, code: "pro_required" }`.
pub fn require_pro(c: &Connection, state: &AccountState, user: &str, now: i64, msg: &str) -> ApiResult<()> {
    if enforced(state) && active_plan(c, user, now)?.is_none() {
        return Err(ApiError::forbidden(msg).coded("pro_required"));
    }
    Ok(())
}

pub(crate) fn info(c: &Connection, user: &str, now: i64, state: &AccountState) -> rusqlite::Result<LicenseInfo> {
    let r = row(c, user)?;
    let plan = active_plan(c, user, now)?.unwrap_or("free");
    let expires = if plan == "free" { None } else { r.as_ref().and_then(|r| r.expires) };
    let features = plan_features(plan);
    let claims = super::token::LicenseClaims {
        user_id: user.to_string(),
        plan: plan.to_string(),
        features: features.iter().map(|f| f.to_string()).collect(),
        expires,
        device_id: None,
        iat: now,
        exp: now + 7 * 86_400_000,
    };
    let token = state.license_signer.sign(&claims);
    let omr = super::quota::omr_quota(c, user, now)?;
    Ok(LicenseInfo {
        plan,
        expires,
        trial_used: r.is_some_and(|r| r.trial_used) || email_used_trial(c, user)?,
        enforced: enforced(state),
        trial_days: state.cfg.trial_days,
        features,
        token,
        omr_pages_used: omr.used,
        omr_pages_limit: enforced(state).then_some(omr.limit),
        omr_pages_resets: omr.resets,
    })
}

pub async fn public_key(State(state): State<AccountState>) -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "publicKey": state.license_signer.public_key_b64url()
    }))
}

pub async fn get(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Json<LicenseInfo>> {
    let now = state.now();
    let st = state.clone();
    Ok(Json(state.db.call(move |c| Ok(info(c, &user.id, now, &st)?)).await?))
}

pub async fn trial(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Json<LicenseInfo>> {
    let now = state.now();
    let days = state.cfg.trial_days;
    let st = state.clone();
    let res = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            if active_plan(&tx, &user.id, now)? == Some("pro") {
                return Ok(Err("Tài khoản đang dùng gói Pro"));
            }
            if row(&tx, &user.id)?.is_some_and(|r| r.trial_used) {
                return Ok(Err("Tài khoản này đã dùng thử Pro rồi"));
            }
            if email_used_trial(&tx, &user.id)? {
                return Ok(Err("Email này đã dùng thử Pro rồi"));
            }
            tx.execute(
                "INSERT OR IGNORE INTO trial_history (email_hash, used_at) VALUES (?1, ?2)",
                params![trial_email_hash(&user.email), now],
            )?;
            tx.execute(
                "INSERT INTO entitlements (user_id, plan, expires, trial_used, source, updated) VALUES (?1, 'trial', ?2, 1, 'trial', ?3)
                 ON CONFLICT(user_id) DO UPDATE SET plan = 'trial', expires = ?2, trial_used = 1, source = 'trial', updated = ?3",
                params![user.id, now + days * 86_400_000, now],
            )?;
            let out = info(&tx, &user.id, now, &st)?;
            tx.commit()?;
            Ok(Ok(out))
        })
        .await?;
    res.map(Json).map_err(|msg| ApiError::new(StatusCode::CONFLICT, msg))
}

/// Cấp / thu hồi gói cho tài khoản theo email (lệnh admin). `days`: None = không hết hạn. Trả về mô tả kết quả.
pub fn grant(c: &Connection, email: &str, plan: &str, days: Option<i64>, now: i64) -> Result<String, String> {
    let email = normalize_email(email).ok_or("email không hợp lệ")?;
    if !matches!(plan, "pro" | "free") {
        return Err("gói phải là pro hoặc free".into());
    }
    let user: String = c
        .query_row("SELECT id FROM users WHERE email = ?1", [&email], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("chưa có tài khoản {email} (người dùng cần đăng nhập app một lần)"))?;
    let expires = days.map(|d| now + d * 86_400_000);
    c.execute(
        "INSERT INTO entitlements (user_id, plan, expires, trial_used, source, updated) VALUES (?1, ?2, ?3, 0, 'admin', ?4)
         ON CONFLICT(user_id) DO UPDATE SET plan = ?2, expires = ?3, source = 'admin', updated = ?4",
        params![user, plan, expires, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(match (plan, days) {
        ("free", _) => format!("{email}: về gói Free"),
        (_, Some(d)) => format!("{email}: Pro {d} ngày"),
        _ => format!("{email}: Pro không hết hạn"),
    })
}
