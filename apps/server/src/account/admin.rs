//! Quản trị: thống kê, người dùng / cấp Pro, đổi mã khuyến mãi, báo cáo vi phạm, nhật ký (L5).
//!
//! Giao diện quản trị nằm trong Strapi (plugin `cms/strapi/src/plugins/piem-admin`, mục "PiEm · Quản trị"): Strapi gọi
//! các API dưới đây bằng token dịch vụ `PIEM_ADMIN_TOKEN` (Bearer) kèm `X-PiEm-Actor: <email người thao tác>`; nhật
//! ký ghi `cms:<email>`. Quyền ai được xem / cấp Pro / kiểm duyệt do vai trò trong Strapi quyết định. Vẫn nhận admin
//! đăng nhập app (email trong `PIEM_ADMIN_EMAILS`) như trước.

use axum::Json;
use axum::extract::{FromRequestParts, Path, Query, State};
use axum::http::StatusCode;
use axum::http::request::Parts;
use axum::response::{IntoResponse, Response};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::AccountState;
use super::auth::{AuthUser, parse_json};
use super::error::{ApiError, ApiResult};
use super::license::{active_plan, grant as license_grant};
use super::limit::ClientIp;

/// Extractor bảo vệ các endpoint admin: token dịch vụ của Strapi, hoặc người dùng có email trong `PIEM_ADMIN_EMAILS`.
/// Không phải admin → 403. `email` = người thao tác (ghi nhật ký): `cms:<email>` khi qua Strapi.
pub struct AdminUser {
    pub email: String,
}

/// So sánh hằng thời gian.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

impl FromRequestParts<AccountState> for AdminUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AccountState) -> Result<Self, ApiError> {
        if let Some(expected) = state.cfg.admin_token.as_deref() {
            let bearer = parts
                .headers
                .get(axum::http::header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.split_once(' '))
                .filter(|(s, _)| s.eq_ignore_ascii_case("bearer"))
                .map(|(_, t)| t.trim());
            if let Some(token) = bearer
                && same(token.as_bytes(), expected.as_bytes())
            {
                let actor = parts
                    .headers
                    .get("x-piem-actor")
                    .and_then(|v| v.to_str().ok())
                    .and_then(super::util::normalize_email)
                    .unwrap_or_else(|| "strapi".into());
                return Ok(AdminUser { email: format!("cms:{actor}") });
            }
        }
        let user = AuthUser::from_request_parts(parts, state).await?;
        let is_admin = state.cfg.admin_emails.iter().any(|e| e.eq_ignore_ascii_case(&user.email));
        if !is_admin {
            return Err(ApiError::forbidden("Chỉ quản trị viên mới có quyền truy cập"));
        }
        Ok(AdminUser { email: user.email })
    }
}

/// Ghi nhật ký thao tác của Admin.
pub fn log_action(
    c: &Connection,
    admin_email: &str,
    action: &str,
    target: Option<&str>,
    details: Option<&str>,
    now: i64,
) -> rusqlite::Result<()> {
    let id = format!("log_{}", uuid::Uuid::new_v4().simple());
    c.execute(
        "INSERT INTO admin_logs (id, admin_email, action, target, details, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, admin_email, action, target, details, now],
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------------------------------
// 1. Thống kê & Kiểm tra quyền Admin

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AdminStats {
    pub total_users: i64,
    pub total_pieces: i64,
    pub total_orders: i64,
    pub total_revenue: i64,
    pub active_pro_users: i64,
}

pub async fn check_admin(_admin: AdminUser) -> ApiResult<Json<Value>> {
    Ok(Json(json!({ "isAdmin": true })))
}

pub async fn get_stats(State(state): State<AccountState>, _admin: AdminUser) -> ApiResult<Json<AdminStats>> {
    let now = state.now();
    let stats = state
        .db
        .call(move |c| {
            let total_users: i64 = c.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
            let total_pieces: i64 = c.query_row("SELECT COUNT(*) FROM pieces WHERE deleted = 0", [], |r| r.get(0))?;
            let total_orders: i64 = c.query_row("SELECT COUNT(*) FROM orders WHERE status = 'paid'", [], |r| r.get(0))?;
            let total_revenue: i64 = c.query_row(
                "SELECT COALESCE(SUM(amount), 0) FROM orders WHERE status = 'paid'",
                [],
                |r| r.get(0),
            )?;
            let active_pro_users: i64 = c.query_row(
                "SELECT COUNT(*) FROM entitlements WHERE plan = 'pro' AND (expires IS NULL OR expires > ?1)",
                [now],
                |r| r.get(0),
            )?;
            Ok(AdminStats {
                total_users,
                total_pieces,
                total_orders,
                total_revenue,
                active_pro_users,
            })
        })
        .await?;
    Ok(Json(stats))
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. Quản lý Người dùng & Cấp quyền Pro

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UserRow {
    pub id: String,
    pub email: String,
    pub name: Option<String>,
    pub created: i64,
    pub plan: String,
    pub expires: Option<i64>,
}

#[derive(Deserialize)]
pub struct QueryUsers {
    pub query: Option<String>,
}

pub async fn list_users(
    State(state): State<AccountState>,
    _admin: AdminUser,
    Query(q): Query<QueryUsers>,
) -> ApiResult<Json<Vec<UserRow>>> {
    let now = state.now();
    let search = q.query.unwrap_or_default().trim().to_lowercase();
    let users = state
        .db
        .call(move |c| {
            let mut list = Vec::new();
            if search.is_empty() {
                let mut stmt = c.prepare(
                    "SELECT u.id, u.email, u.name, u.created, e.plan, e.expires
                     FROM users u LEFT JOIN entitlements e ON e.user_id = u.id
                     ORDER BY u.created DESC LIMIT 50",
                )?;
                let rows = stmt.query_map([], |r| {
                    let id: String = r.get(0)?;
                    let email: String = r.get(1)?;
                    let name: Option<String> = r.get(2)?;
                    let created: i64 = r.get(3)?;
                    let raw_plan: Option<String> = r.get(4)?;
                    let expires: Option<i64> = r.get(5)?;
                    let is_live = expires.is_none_or(|e| e > now);
                    let plan = match raw_plan.as_deref() {
                        Some("pro") if is_live => "pro".to_string(),
                        Some("trial") if is_live => "trial".to_string(),
                        _ => "free".to_string(),
                    };
                    Ok(UserRow { id, email, name, created, plan, expires })
                })?;
                for r in rows {
                    list.push(r?);
                }
            } else {
                let pattern = format!("%{search}%");
                let mut stmt = c.prepare(
                    "SELECT u.id, u.email, u.name, u.created, e.plan, e.expires
                     FROM users u LEFT JOIN entitlements e ON e.user_id = u.id
                     WHERE u.email LIKE ?1 OR u.name LIKE ?1
                     ORDER BY u.created DESC LIMIT 50",
                )?;
                let rows = stmt.query_map([&pattern], |r| {
                    let id: String = r.get(0)?;
                    let email: String = r.get(1)?;
                    let name: Option<String> = r.get(2)?;
                    let created: i64 = r.get(3)?;
                    let raw_plan: Option<String> = r.get(4)?;
                    let expires: Option<i64> = r.get(5)?;
                    let is_live = expires.is_none_or(|e| e > now);
                    let plan = match raw_plan.as_deref() {
                        Some("pro") if is_live => "pro".to_string(),
                        Some("trial") if is_live => "trial".to_string(),
                        _ => "free".to_string(),
                    };
                    Ok(UserRow { id, email, name, created, plan, expires })
                })?;
                for r in rows {
                    list.push(r?);
                }
            }
            Ok(list)
        })
        .await?;
    Ok(Json(users))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrantRequest {
    pub email: String,
    pub plan: String,
    pub days: Option<i64>,
}

pub async fn admin_grant(
    State(state): State<AccountState>,
    admin: AdminUser,
    body: axum::body::Bytes,
) -> ApiResult<Json<Value>> {
    let req: GrantRequest = parse_json(&body)?;
    let now = state.now();
    let admin_email = admin.email.clone();
    let target_email = req.email.clone();
    let plan = req.plan.clone();
    let days = req.days;

    let res = state
        .db
        .call(move |c| {
            let msg = license_grant(c, &target_email, &plan, days, now).map_err(|e| ApiError::bad_request(e))?;
            log_action(c, &admin_email, "grant", Some(&target_email), Some(&msg), now)?;
            if plan == "pro" {
                let uid: Option<String> = c
                    .query_row("SELECT id FROM users WHERE email = ?1", [super::util::normalize_email(&target_email).unwrap_or_default()], |r| r.get(0))
                    .optional()?;
                if let Some(uid) = uid {
                    super::notify::emit(c, &uid, &super::events::pro_granted(days), now)?;
                }
            }
            Ok(msg)
        })
        .await?;

    Ok(Json(json!({ "message": res })))
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. Mã khuyến mãi / Coupon

// Mã khuyến mãi soạn trong Strapi, máy chủ nhận qua bản phát hành (content.rs). Ở đây chỉ còn đổi mã.

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedeemRequest {
    pub code: String,
}

/// Người dùng đổi mã nhận Pro (`POST /api/license/redeem`).
pub async fn redeem_promo(
    State(state): State<AccountState>,
    user: AuthUser,
    body: axum::body::Bytes,
) -> ApiResult<Json<Value>> {
    let req: RedeemRequest = parse_json(&body)?;
    let code = req.code.trim().to_uppercase();
    let uid = user.id.clone();
    let now = state.now();

    let res = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let promo: Option<(Option<i64>, i64, i64, Option<i64>)> = tx
                .query_row(
                    "SELECT days, max_uses, used_count, expires_at FROM promo_codes WHERE code = ?1",
                    [&code],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?;

            let Some((days, max_uses, used_count, expires_at)) = promo else {
                return Ok(Err(PromoError::NotFound));
            };

            if let Some(exp) = expires_at && now >= exp {
                return Ok(Err(PromoError::Expired(exp)));
            }
            if max_uses > 0 && used_count >= max_uses {
                return Ok(Err(PromoError::UsedUp));
            }

            // Kiểm tra user đã nhập mã này chưa
            let already: bool = tx
                .query_row(
                    "SELECT 1 FROM promo_redemptions WHERE code = ?1 AND user_id = ?2",
                    params![code, uid],
                    |_| Ok(true),
                )
                .optional()?
                .unwrap_or(false);

            if already {
                return Ok(Err(PromoError::AlreadyUsed));
            }

            // Cập nhật lượt dùng
            tx.execute("UPDATE promo_codes SET used_count = used_count + 1 WHERE code = ?1", [&code])?;
            tx.execute(
                "INSERT INTO promo_redemptions (code, user_id, redeemed_at) VALUES (?1, ?2, ?3)",
                params![code, uid, now],
            )?;

            // Nâng cấp Pro
            let current_plan = active_plan(&tx, &uid, now)?;
            let current_expires: Option<i64> = tx
                .query_row("SELECT expires FROM entitlements WHERE user_id = ?1", [&uid], |r| r.get(0))
                .optional()?
                .flatten();

            let new_expires = match days {
                None => None,
                Some(d) => {
                    let base_time = if current_plan == Some("pro") && current_expires.is_some_and(|e| e > now) {
                        current_expires.unwrap()
                    } else {
                        now
                    };
                    Some(base_time + d * 86_400_000)
                }
            };

            tx.execute(
                "INSERT INTO entitlements (user_id, plan, expires, trial_used, source, updated)
                 VALUES (?1, 'pro', ?2, 1, 'promo', ?3)
                 ON CONFLICT(user_id) DO UPDATE SET plan = 'pro', expires = ?2, source = 'promo', updated = ?3",
                params![uid, new_expires, now],
            )?;

            tx.commit()?;
            Ok(Ok(days))
        })
        .await?;

    match res {
        // `days` = null → Pro trọn đời. `message` cho app cũ; app mới tự dựng câu theo ngôn ngữ từ `days`.
        Ok(days) => Ok(Json(json!({
            "success": true,
            "days": days,
            "message": match days {
                Some(d) => format!("Đã kích hoạt PiEm Pro thêm {d} ngày."),
                None => "Đã kích hoạt PiEm Pro trọn đời.".to_string(),
            }
        }))),
        Err(e) => Err(promo_error(e)),
    }
}

enum PromoError {
    NotFound,
    /// Hết hạn lúc (ms).
    Expired(i64),
    UsedUp,
    AlreadyUsed,
}

/// Lỗi đổi mã khuyến mãi: có `code` (`promo_not_found` | `promo_expired` + `expiredAt` | `promo_used_up` |
/// `promo_already_used`) để app hiện câu theo ngôn ngữ; câu tiếng Việt dành cho app cũ.
fn promo_error(e: PromoError) -> ApiError {
    match e {
        PromoError::NotFound => {
            ApiError::bad_request("Mã khuyến mãi không đúng. Hãy kiểm tra lại từng ký tự (không phân biệt chữ hoa / thường).")
                .coded("promo_not_found")
        }
        PromoError::Expired(at) => ApiError::bad_request(format!(
            "Mã khuyến mãi này đã hết hạn từ ngày {}.",
            super::mail_templates::vn_time(at, false)
        ))
        .coded("promo_expired")
        .with("expiredAt", json!(at)),
        PromoError::UsedUp => {
            ApiError::bad_request("Mã khuyến mãi này đã hết lượt sử dụng.").coded("promo_used_up")
        }
        PromoError::AlreadyUsed => ApiError::bad_request("Tài khoản của bạn đã dùng mã này rồi — mỗi tài khoản chỉ dùng được một lần.")
            .coded("promo_already_used"),
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. Báo cáo nội dung vi phạm

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReportRow {
    pub id: String,
    pub share_code: String,
    pub reason: String,
    pub details: Option<String>,
    pub created_at: i64,
    pub resolved: bool,
    pub piece_title: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateReportRequest {
    pub reason: String,
    pub details: Option<String>,
}

/// Gửi báo cáo vi phạm chia sẻ (`POST /api/s/{code}/report`).
pub async fn submit_report(
    State(state): State<AccountState>,
    axum::extract::Extension(ClientIp(ip)): axum::extract::Extension<ClientIp>,
    Path(code): Path<String>,
    body: axum::body::Bytes,
) -> ApiResult<Json<Value>> {
    let req: CreateReportRequest = parse_json(&body)?;
    let reason = req.reason.trim().to_string();
    if reason.is_empty() {
        return Err(ApiError::bad_request("Vui lòng nêu lý do báo cáo"));
    }
    let details = req.details.map(|d| d.trim().to_string()).filter(|d| !d.is_empty());
    let report_id = format!("rep_{}", uuid::Uuid::new_v4().simple());
    let now = state.now();
    let cd = code.clone();
    let ip_str = ip.to_string();

    let exists: bool = state
        .db
        .call(move |c| {
            let ok: bool = c.query_row("SELECT 1 FROM shares WHERE code = ?1", [&cd], |_| Ok(true)).optional()?.unwrap_or(false);
            if ok {
                c.execute(
                    "INSERT INTO reports (id, share_code, reason, details, reporter_ip, created_at, resolved)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
                    params![report_id, cd, reason, details, ip_str, now],
                )?;
            }
            Ok(ok)
        })
        .await?;

    if !exists {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Không tìm thấy link chia sẻ"));
    }

    Ok(Json(json!({ "success": true, "message": "Cảm ơn bạn đã báo cáo. Chúng tôi sẽ xem xét xử lý." })))
}

pub async fn list_reports(State(state): State<AccountState>, _admin: AdminUser) -> ApiResult<Json<Vec<ReportRow>>> {
    let reports = state
        .db
        .call(|c| {
            let mut stmt = c.prepare(
                "SELECT r.id, r.share_code, r.reason, r.details, r.created_at, r.resolved, COALESCE(s.title, p.title)
                 FROM reports r LEFT JOIN shares s ON s.code = r.share_code LEFT JOIN pieces p ON p.id = s.piece_id
                 ORDER BY r.created_at DESC LIMIT 100",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(ReportRow {
                    id: row.get(0)?,
                    share_code: row.get(1)?,
                    reason: row.get(2)?,
                    details: row.get(3)?,
                    created_at: row.get(4)?,
                    resolved: row.get::<_, i64>(5)? != 0,
                    piece_title: row.get(6)?,
                })
            })?;
            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
        .await?;
    Ok(Json(reports))
}

/// Báo cáo không vi phạm → đánh dấu đã xử lý, giữ link (`POST /api/admin/reports/{id}/dismiss`).
pub async fn dismiss_report(State(state): State<AccountState>, admin: AdminUser, Path(id): Path<String>) -> ApiResult<Response> {
    let now = state.now();
    let found = state
        .db
        .call(move |c| {
            let code: Option<String> = c
                .query_row("SELECT share_code FROM reports WHERE id = ?1", [&id], |r| r.get(0))
                .optional()?;
            let Some(code) = code else { return Ok(false) };
            c.execute("UPDATE reports SET resolved = 1 WHERE id = ?1", [&id])?;
            log_action(c, &admin.email, "dismiss_report", Some(&code), Some(&id), now)?;
            Ok(true)
        })
        .await?;
    if !found {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Không tìm thấy báo cáo"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Admin xoá link chia sẻ vi phạm (`DELETE /api/admin/shares/{code}`).
pub async fn remove_shared_content(
    State(state): State<AccountState>,
    admin: AdminUser,
    Path(code): Path<String>,
) -> ApiResult<Response> {
    let admin_email = admin.email.clone();
    let now = state.now();
    let cd = code.clone();

    let deleted = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let owner: Option<(String, String)> = tx
                .query_row(
                    "SELECT p.owner, COALESCE(s.title, p.title) FROM shares s JOIN pieces p ON p.id = s.piece_id WHERE s.code = ?1",
                    [&cd],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let n = tx.execute("DELETE FROM shares WHERE code = ?1", [&cd])?;
            if let (true, Some((uid, title))) = (n > 0, &owner) {
                super::notify::emit(&tx, uid, &super::events::share_removed(title), now)?;
            }
            if n > 0 {
                tx.execute("UPDATE reports SET resolved = 1 WHERE share_code = ?1", [&cd])?;
                log_action(&tx, &admin_email, "remove_share", Some(&cd), None, now)?;
                tx.commit()?;
                Ok(true)
            } else {
                Ok(false)
            }
        })
        .await?;

    if !deleted {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Không tìm thấy link chia sẻ"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------------------------------------------------
// 5. Nhật ký Admin

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AdminLogRow {
    pub id: String,
    pub admin_email: String,
    pub action: String,
    pub target: Option<String>,
    pub details: Option<String>,
    pub created_at: i64,
}

pub async fn list_logs(State(state): State<AccountState>, _admin: AdminUser) -> ApiResult<Json<Vec<AdminLogRow>>> {
    let logs = state
        .db
        .call(|c| {
            let mut stmt = c.prepare(
                "SELECT id, admin_email, action, target, details, created_at FROM admin_logs ORDER BY created_at DESC LIMIT 100",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok(AdminLogRow {
                    id: r.get(0)?,
                    admin_email: r.get(1)?,
                    action: r.get(2)?,
                    target: r.get(3)?,
                    details: r.get(4)?,
                    created_at: r.get(5)?,
                })
            })?;
            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
        .await?;
    Ok(Json(logs))
}
