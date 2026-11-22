//! Chia sẻ bằng link (`/s/<mã>`, chỉ xem) và mời sửa theo email.
//!
//! Giới hạn gói (PLAN.md, Phần 2; chỉ khi [`license::enforced`], tức `PIEM_CONTENT_OPEN` tắt): Sáng tác chỉ dành cho
//! Pro / dùng thử, nên tạo link chia sẻ và mời sửa chung cũng vậy → Free 403 `{ error, code: "pro_required" }`.
//! Hạ từ Pro xuống Free: link cũ vẫn mở được (`GET /api/s/{code}` công khai), người đã được mời vẫn xem được bài;
//! xem / tắt link, xem / bỏ lời mời vẫn mở cho mọi gói.

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::Extension;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::json;
use serde_json::value::RawValue;

use super::AccountState;
use super::auth::{AuthUser, parse_json};
use super::error::{ApiError, ApiResult};
use super::license::require_pro;
use super::limit::ClientIp;
use super::pieces::{Role, check_id, raw_json, require};
use super::util::{normalize_email, random_share_code};

#[derive(Deserialize, Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum ShareMode {
    /// Bản chụp lúc tạo link.
    Snapshot,
    /// Luôn bản mới nhất.
    Live,
}

impl ShareMode {
    fn parse(s: &str) -> Self {
        if s == "live" { ShareMode::Live } else { ShareMode::Snapshot }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateBody {
    mode: ShareMode,
    #[serde(default)]
    allow_download: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareInfo {
    code: String,
    url: String,
    mode: ShareMode,
    allow_download: bool,
    created: i64,
    /// Bản chụp: rev lúc chụp; live: null.
    rev: Option<i64>,
}

fn share_url(state: &AccountState, code: &str) -> String {
    format!("{}/s/{code}", state.cfg.public_url)
}

fn owner_only(role: Role) -> ApiResult<()> {
    if role == Role::Owner { Ok(()) } else { Err(ApiError::forbidden("Chỉ chủ bài mới làm được việc này")) }
}

/// Tạo link chia sẻ (chỉ chủ bài, gói Pro / dùng thử khi áp gói, bài chưa xoá) → `{ code, url, mode, allowDownload,
/// created, rev }`.
pub async fn create(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>, body: Bytes) -> ApiResult<Response> {
    check_id(&id)?;
    let body: CreateBody = parse_json(&body)?;
    let code = random_share_code();
    let now = state.now();
    let max = state.cfg.max_shares_per_piece;
    let st = state.clone();
    let c2 = code.clone();
    let rev = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let a = require(&tx, &id, &user)?;
            owner_only(a.role)?;
            require_pro(&tx, &st, &user.id, now, "Chia sẻ bài bằng link là tính năng của gói Pro. Nâng cấp Pro để chia sẻ bài.")?;
            if a.deleted {
                return Err(ApiError::bad_request("Bài đã bị xoá"));
            }
            let n: i64 = tx.query_row("SELECT COUNT(*) FROM shares WHERE piece_id = ?1", [&id], |r| r.get(0))?;
            if n >= max {
                return Err(ApiError::forbidden(format!("Bài đã có {max} link chia sẻ, hãy tắt bớt link cũ")));
            }
            let rev = match body.mode {
                ShareMode::Snapshot => {
                    tx.execute(
                        "INSERT INTO shares (code, piece_id, mode, allow_download, title, composer, snapshot, snapshot_rev, created)
                         SELECT ?1, id, 'snapshot', ?2, title, composer, data, rev, ?3 FROM pieces WHERE id = ?4",
                        params![c2, body.allow_download, now, id],
                    )?;
                    Some(a.rev)
                }
                ShareMode::Live => {
                    tx.execute(
                        "INSERT INTO shares (code, piece_id, mode, allow_download, created) VALUES (?1, ?2, 'live', ?3, ?4)",
                        params![c2, id, body.allow_download, now],
                    )?;
                    None
                }
            };
            tx.commit()?;
            Ok(rev)
        })
        .await?;
    let info = ShareInfo { url: share_url(&state, &code), code, mode: body.mode, allow_download: body.allow_download, created: now, rev };
    Ok((StatusCode::CREATED, Json(info)).into_response())
}

pub async fn list(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let rows = state
        .db
        .call(move |c| {
            owner_only(require(c, &id, &user)?.role)?;
            let mut st = c.prepare(
                "SELECT code, mode, allow_download, created, snapshot_rev FROM shares WHERE piece_id = ?1 ORDER BY created DESC",
            )?;
            let rows = st
                .query_map([&id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, bool>(2)?, r.get::<_, i64>(3)?, r.get::<_, Option<i64>>(4)?))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
        .await?;
    let shares: Vec<ShareInfo> = rows
        .into_iter()
        .map(|(code, mode, allow_download, created, rev)| ShareInfo {
            url: share_url(&state, &code),
            code,
            mode: ShareMode::parse(&mode),
            allow_download,
            created,
            rev,
        })
        .collect();
    Ok(Json(json!({ "shares": shares })).into_response())
}

/// Tắt link (chỉ chủ bài) → 204; link không tồn tại / không phải của mình → 404.
pub async fn remove(State(state): State<AccountState>, user: AuthUser, Path(code): Path<String>) -> ApiResult<Response> {
    let n = state
        .db
        .call(move |c| {
            Ok(c.execute(
                "DELETE FROM shares WHERE code = ?1 AND piece_id IN (SELECT id FROM pieces WHERE owner = ?2)",
                params![code, user.id],
            )?)
        })
        .await?;
    if n == 0 {
        return Err(ApiError::not_found("Không tìm thấy link chia sẻ"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SharedView {
    title: String,
    composer: Option<String>,
    data: Box<RawValue>,
    allow_download: bool,
    mode: ShareMode,
    rev: i64,
}

/// Mở link chia sẻ (công khai, không cần đăng nhập). Link đã tắt / bài đã xoá → 404.
pub async fn public(
    State(state): State<AccountState>,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    Path(code): Path<String>,
) -> ApiResult<Response> {
    state.limiter.check_api(&format!("share-ip:{ip}"), state.cfg.limits.share_ip)?;
    let gone = || ApiError::not_found("Link chia sẻ không tồn tại hoặc đã bị tắt");
    if code.is_empty() || code.len() > 64 {
        return Err(gone());
    }
    let view = state
        .db
        .call(move |c| {
            #[allow(clippy::type_complexity)]
            let row: Option<(String, bool, Option<String>, Option<String>, Option<Vec<u8>>, Option<i64>, String, Option<String>, Vec<u8>, i64, bool)> = c
                .query_row(
                    "SELECT s.mode, s.allow_download, s.title, s.composer, s.snapshot, s.snapshot_rev,
                            p.title, p.composer, p.data, p.rev, p.deleted
                     FROM shares s JOIN pieces p ON p.id = s.piece_id WHERE s.code = ?1",
                    [&code],
                    |r| {
                        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?))
                    },
                )
                .optional()?;
            let Some((mode, allow_download, s_title, s_composer, snapshot, snap_rev, p_title, p_composer, p_data, p_rev, deleted)) = row else {
                return Ok(None);
            };
            if deleted {
                return Ok(None);
            }
            let mode = ShareMode::parse(&mode);
            let view = match (mode, snapshot) {
                (ShareMode::Snapshot, Some(snap)) => SharedView {
                    title: s_title.unwrap_or(p_title),
                    composer: s_composer,
                    data: raw_json(&snap)?,
                    allow_download,
                    mode,
                    rev: snap_rev.unwrap_or(p_rev),
                },
                _ => SharedView { title: p_title, composer: p_composer, data: raw_json(&p_data)?, allow_download, mode, rev: p_rev },
            };
            Ok(Some(view))
        })
        .await?
        .ok_or_else(gone)?;
    let mut res = Json(view).into_response();
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res.headers_mut().insert("x-robots-tag", HeaderValue::from_static("noindex, nofollow"));
    Ok(res)
}

// --- Mời sửa ----------------------------------------------------------------------------------------------------------

#[derive(Deserialize)]
struct InviteBody {
    email: String,
}

#[derive(Serialize)]
struct Collaborator {
    email: String,
    added: i64,
}

/// Mời sửa (chỉ chủ bài, gói Pro / dùng thử khi áp gói) → 201 `{ email, added }`. Người được mời thấy bài khi đăng
/// nhập bằng email đó. Có SMTP thì gửi thư báo (không chặn phản hồi).
pub async fn add_collaborator(
    State(state): State<AccountState>,
    user: AuthUser,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    Path(id): Path<String>,
    body: Bytes,
) -> ApiResult<Response> {
    check_id(&id)?;
    let body: InviteBody = parse_json(&body)?;
    let email = normalize_email(&body.email).ok_or_else(|| ApiError::bad_request("Địa chỉ email không hợp lệ"))?;
    if email == user.email {
        return Err(ApiError::bad_request("Bạn đã là chủ bài này"));
    }
    // Kiểm gói trước giới hạn tần suất: tài khoản Free bị từ chối không tốn lượt mời.
    let (st, uid, now) = (state.clone(), user.id.clone(), state.now());
    state
        .db
        .call(move |c| require_pro(c, &st, &uid, now, "Mời người khác cùng sửa bài là tính năng của gói Pro. Nâng cấp Pro để mời sửa chung."))
        .await?;
    // Mỗi lượt mời mới gửi một thư bằng SMTP của người vận hành → giới hạn riêng (như mọi đường gửi thư khác),
    // kể cả theo địa chỉ được mời để một người không bị nhiều tài khoản dội thư.
    let lim = state.cfg.limits;
    state.limiter.check_api(&format!("invite-user:{}", user.id), lim.invite_user)?;
    state.limiter.check_api(&format!("invite-ip:{ip}"), lim.invite_ip)?;
    state.limiter.check_api(&format!("invite-addr:{email}"), lim.invite_addr)?;
    let now = state.now();
    let max = state.cfg.max_collaborators;
    let (em, owner_email) = (email.clone(), user.email.clone());
    let (title, inserted) = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let a = require(&tx, &id, &user)?;
            owner_only(a.role)?;
            let n: i64 = tx.query_row("SELECT COUNT(*) FROM collaborators WHERE piece_id = ?1", [&id], |r| r.get(0))?;
            let exists = tx
                .query_row("SELECT 1 FROM collaborators WHERE piece_id = ?1 AND email = ?2", params![id, em], |_| Ok(()))
                .optional()?
                .is_some();
            if !exists && n >= max {
                return Err(ApiError::forbidden(format!("Mỗi bài mời tối đa {max} người")));
            }
            let inserted = tx.execute(
                "INSERT OR IGNORE INTO collaborators (piece_id, email, added) VALUES (?1, ?2, ?3)",
                params![id, em, now],
            )? > 0;
            let title: String = tx.query_row("SELECT title FROM pieces WHERE id = ?1", [&id], |r| r.get(0))?;
            tx.commit()?;
            Ok((title, inserted))
        })
        .await?;
    if inserted && state.mailer.delivers() {
        let st = state.clone();
        let to = email.clone();
        tokio::spawn(async move {
            let subject = format!("{owner_email} mời bạn cùng sửa bài “{title}” trên PiEm");
            let body = format!(
                "{owner_email} mời bạn cùng sửa bài “{title}” trên PiEm.\n\n\
                 Mở {url} và đăng nhập bằng địa chỉ email này ({to}) — bài sẽ hiện trong “Bài của tôi”.\n\n\
                 ---\n{owner_email} invited you to edit “{title}” on PiEm. Open {url} and sign in with this email address.\n",
                url = st.cfg.public_url
            );
            if let Err(e) = st.mailer.send(&to, &subject, body).await {
                eprintln!("gửi thư mời sửa lỗi: {e}");
            }
        });
    }
    Ok((StatusCode::CREATED, Json(json!({ "email": email, "added": now }))).into_response())
}

/// Danh sách người được mời (chủ bài và người được mời đều xem được) → `{ owner, collaborators: [{email, added}] }`.
pub async fn list_collaborators(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let (owner, list) = state
        .db
        .call(move |c| {
            require(c, &id, &user)?;
            let owner: String =
                c.query_row("SELECT u.email FROM pieces p JOIN users u ON u.id = p.owner WHERE p.id = ?1", [&id], |r| r.get(0))?;
            let mut st = c.prepare("SELECT email, added FROM collaborators WHERE piece_id = ?1 ORDER BY added")?;
            let rows = st
                .query_map([&id], |r| Ok(Collaborator { email: r.get(0)?, added: r.get(1)? }))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok((owner, rows))
        })
        .await?;
    Ok(Json(json!({ "owner": owner, "collaborators": list })).into_response())
}

/// Bỏ lời mời: chủ bài bỏ bất kỳ ai; người được mời tự rời bài (email của chính mình) → 204.
pub async fn remove_collaborator(
    State(state): State<AccountState>,
    user: AuthUser,
    Path((id, email)): Path<(String, String)>,
) -> ApiResult<Response> {
    check_id(&id)?;
    let email = normalize_email(&email).ok_or_else(|| ApiError::bad_request("Địa chỉ email không hợp lệ"))?;
    let n = state
        .db
        .call(move |c| {
            let a = require(c, &id, &user)?;
            if a.role != Role::Owner && email != user.email {
                return Err(ApiError::forbidden("Chỉ chủ bài mới bỏ được lời mời của người khác"));
            }
            Ok(c.execute("DELETE FROM collaborators WHERE piece_id = ?1 AND email = ?2", params![id, email])?)
        })
        .await?;
    if n == 0 {
        return Err(ApiError::not_found("Người này không có trong danh sách mời"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_parse() {
        assert_eq!(ShareMode::parse("live"), ShareMode::Live);
        assert_eq!(ShareMode::parse("snapshot"), ShareMode::Snapshot);
    }
}
