//! Đăng nhập (mã 6 số / link qua email, Google), phiên, `/api/me`, xoá tài khoản.

use axum::Json;
use axum::extract::{FromRef, FromRequestParts, Query, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use axum::Extension;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::AccountState;
use super::error::{ApiError, ApiResult};
use super::limit::ClientIp;
use super::util::{normalize_email, percent_encode, random_code, random_token, sha256};

pub const COOKIE: &str = "piem_session";
const CODE_TTL_MS: i64 = 15 * 60 * 1000;
const MAX_ATTEMPTS: i64 = 5;
/// Gia hạn phiên trượt tối đa mỗi giờ một lần (đỡ ghi DB mỗi request).
const TOUCH_EVERY_MS: i64 = 3600 * 1000;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: String,
    pub email: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub created: i64,
    /// Đã đặt mật khẩu chưa (tài khoản cũ / Google có thể chỉ đăng nhập bằng mã email hoặc Google).
    pub has_password: bool,
}

/// Người dùng đã đăng nhập (extractor). Thiếu / sai phiên → 401. Đã áp giới hạn tần suất theo tài khoản.
/// Dùng được với mọi state lấy ra được [`AccountState`] (`FromRef`), vd router OMR.
#[derive(Clone, Debug)]
pub struct AuthUser {
    pub id: String,
    pub email: String,
    token_hash: Vec<u8>,
}

impl AuthUser {
    pub fn token_hash(&self) -> &[u8] {
        &self.token_hash
    }
}

fn bearer(headers: &HeaderMap) -> Option<String> {
    let v = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = v.split_once(' ')?;
    scheme.eq_ignore_ascii_case("bearer").then(|| token.trim().to_string()).filter(|t| !t.is_empty())
}

fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')).find_map(|kv| {
        let (k, v) = kv.trim().split_once('=')?;
        (k == name && !v.is_empty()).then(|| v.to_string())
    })
}

impl<S: Send + Sync> FromRequestParts<S> for AuthUser
where
    AccountState: FromRef<S>,
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, ApiError> {
        let state = &AccountState::from_ref(state);
        let (token, via_cookie) = match bearer(&parts.headers) {
            Some(t) => (t, false),
            None => (cookie(&parts.headers, COOKIE).ok_or_else(ApiError::unauthorized)?, true),
        };
        // Phiên qua cookie + request thay đổi dữ liệu: Origin (nếu có) phải là origin của app (chống CSRF,
        // bổ sung cho SameSite=Lax).
        if via_cookie
            && !matches!(parts.method, Method::GET | Method::HEAD)
            && let Some(origin) = parts.headers.get(header::ORIGIN).and_then(|v| v.to_str().ok())
            && !state.cfg.allowed_origins.iter().any(|o| o == origin)
        {
            return Err(ApiError::forbidden("Nguồn gửi yêu cầu không được phép"));
        }
        let hash = sha256(token.as_bytes());
        let now = state.now();
        let ttl = state.cfg.session_days * 86_400_000;
        let h = hash.clone();
        let found = state
            .db
            .call(move |c| {
                let row = c
                    .query_row(
                        "SELECT u.id, u.email, s.last_used FROM sessions s JOIN users u ON u.id = s.user_id
                         WHERE s.token_hash = ?1 AND s.expires > ?2",
                        params![h, now],
                        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)),
                    )
                    .optional()?;
                if let Some((_, _, last_used)) = &row
                    && now - last_used > TOUCH_EVERY_MS
                {
                    c.execute("UPDATE sessions SET last_used = ?1, expires = ?2 WHERE token_hash = ?3", params![now, now + ttl, h])?;
                }
                Ok(row)
            })
            .await?;
        let (id, email, _) = found.ok_or_else(ApiError::unauthorized)?;
        state.limiter.check_api(&format!("user:{id}"), state.cfg.limits.user)?;
        Ok(AuthUser { id, email, token_hash: hash })
    }
}

fn session_cookie(state: &AccountState, token: &str) -> HeaderValue {
    let max_age = state.cfg.session_days * 86_400;
    HeaderValue::from_str(&format!("{COOKIE}={token}; Path=/api; Max-Age={max_age}; HttpOnly; Secure; SameSite=Lax"))
        .expect("token base64url là ASCII hợp lệ")
}

fn clear_cookie() -> HeaderValue {
    HeaderValue::from_static("piem_session=; Path=/api; Max-Age=0; HttpOnly; Secure; SameSite=Lax")
}

fn user_from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<User> {
    Ok(User { id: r.get(0)?, email: r.get(1)?, name: r.get(2)?, created: r.get(3)?, has_password: r.get(4)? })
}

pub(crate) fn load_user(c: &Connection, id: &str) -> rusqlite::Result<User> {
    c.query_row(
        "SELECT id, email, name, created, password_hash IS NOT NULL FROM users WHERE id = ?1",
        [id],
        user_from_row,
    )
}

/// Tìm theo email, chưa có thì tạo.
fn upsert_user_by_email(c: &Connection, email: &str, now: i64) -> rusqlite::Result<User> {
    let id: Option<String> = c.query_row("SELECT id FROM users WHERE email = ?1", [email], |r| r.get(0)).optional()?;
    let id = match id {
        Some(id) => id,
        None => {
            let id = uuid::Uuid::new_v4().simple().to_string();
            c.execute("INSERT INTO users (id, email, created) VALUES (?1, ?2, ?3)", params![id, email, now])?;
            id
        }
    };
    load_user(c, &id)
}

/// Tài khoản vừa được tạo (đăng ký, hoặc đăng nhập lần đầu bằng mã email / Google) → gửi thư chào mừng (chạy nền,
/// lỗi chỉ ghi log — không chặn đăng nhập).
pub(crate) fn send_welcome(state: &AccountState, user: &User) {
    if !state.mailer.delivers() {
        return;
    }
    let st = state.clone();
    let (to, name) = (user.email.clone(), user.name.clone());
    tokio::spawn(async move {
        let mail = super::mail_templates::welcome(name.as_deref(), &st.cfg.public_url);
        if let Err(e) = st.mailer.send_mail(&to, &mail).await {
            eprintln!("gửi thư chào mừng lỗi: {e}");
        }
    });
}

pub(crate) enum CodeError {
    Wrong(i64),
    Expired,
    TooMany,
}

/// Lỗi khi nhập mã 6 số / bấm link trong thư. Có `code` (`code_wrong` | `code_expired` | `code_too_many`) để app hiện
/// câu theo ngôn ngữ đang chọn; câu tiếng Việt ở đây dành cho app cũ.
pub(crate) fn code_error(e: CodeError) -> ApiError {
    match e {
        CodeError::Wrong(left) => ApiError::bad_request(format!(
            "Mã không đúng. Hãy kiểm tra lại 6 số trong email mới nhất (còn {left} lần thử)."
        ))
        .coded("code_wrong")
        .with("attemptsLeft", json!(left)),
        CodeError::Expired => ApiError::bad_request(format!(
            "Mã đã hết hạn hoặc không còn dùng được (mỗi mã chỉ dùng trong {} phút). Hãy xin mã mới.",
            CODE_TTL_MS / 60_000
        ))
        .coded("code_expired"),
        CodeError::TooMany => {
            ApiError::bad_request(format!("Bạn đã nhập sai {MAX_ATTEMPTS} lần nên mã này không dùng được nữa. Hãy xin mã mới."))
                .coded("code_too_many")
        }
    }
}

/// Giới hạn số thiết bị đăng nhập đồng thời tối đa cho một tài khoản.
pub const MAX_ACTIVE_DEVICES: usize = 3;

pub(crate) fn create_session(
    c: &Connection,
    user_id: &str,
    now: i64,
    ttl_ms: i64,
    user_agent: Option<&str>,
    ip: Option<&str>,
    device_id: Option<&str>,
    force: bool,
) -> rusqlite::Result<Result<String, usize>> {
    // 1. Dọn dẹp phiên đã hết hạn
    c.execute(
        "DELETE FROM sessions WHERE user_id = ?1 AND expires <= ?2",
        params![user_id, now],
    )?;

    // Máy mới: tài khoản đang đăng nhập ở máy khác mà máy này chưa có phiên → tin + email bảo mật (lần đăng nhập đầu
    // tiên của tài khoản không báo).
    if let Some(did) = device_id.filter(|s| !s.is_empty()) {
        let known: bool = c
            .query_row("SELECT 1 FROM sessions WHERE user_id = ?1 AND device_id = ?2 LIMIT 1", params![user_id, did], |_| Ok(()))
            .optional()?
            .is_some();
        let others: bool = c
            .query_row(
                "SELECT 1 FROM sessions WHERE user_id = ?1 AND (device_id IS NULL OR device_id != ?2) LIMIT 1",
                params![user_id, did],
                |_| Ok(()),
            )
            .optional()?
            .is_some();
        if !known && others {
            super::notify::emit(c, user_id, &super::events::new_device(user_agent, now), now)?;
        }
    }

    // 2. Nếu cùng device_id đã có phiên trên thiết bị này, xoá phiên cũ để thay phiên mới
    if let Some(did) = device_id.filter(|s| !s.is_empty()) {
        c.execute(
            "DELETE FROM sessions WHERE user_id = ?1 AND device_id = ?2",
            params![user_id, did],
        )?;
    }

    // 3. Đếm số phiên hoạt động hiện tại (sắp xếp theo last_used ASC: cũ nhất trước)
    let mut stmt = c.prepare(
        "SELECT token_hash FROM sessions WHERE user_id = ?1 AND expires > ?2 ORDER BY last_used ASC",
    )?;
    let active_hashes: Vec<Vec<u8>> = stmt
        .query_map(params![user_id, now], |r| r.get(0))?
        .collect::<Result<_, _>>()?;

    if active_hashes.len() >= MAX_ACTIVE_DEVICES {
        if !force {
            return Ok(Err(active_hashes.len()));
        }
        // Khi force = true: thu hồi phiên cũ nhất để chừa chỗ cho phiên mới
        let to_remove = active_hashes.len() + 1 - MAX_ACTIVE_DEVICES;
        for h in active_hashes.iter().take(to_remove) {
            c.execute("DELETE FROM sessions WHERE token_hash = ?1", [h])?;
        }
    }

    let token = random_token();
    c.execute(
        "INSERT INTO sessions (token_hash, user_id, created, last_used, expires, user_agent, ip, device_id)
         VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7)",
        params![sha256(token.as_bytes()), user_id, now, now + ttl_ms, user_agent, ip, device_id],
    )?;
    Ok(Ok(token))
}

/// Phản hồi đăng nhập thành công: `{ token, user, expires }` + cookie phiên.
pub(crate) fn login_response(state: &AccountState, token: String, user: User) -> Response {
    let expires = state.now() + state.cfg.session_days * 86_400_000;
    let mut res = Json(json!({ "token": token, "user": user, "expires": expires })).into_response();
    res.headers_mut().insert(header::SET_COOKIE, session_cookie(state, &token));
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

// ---------------------------------------------------------------------------------------------------------------------

pub async fn config(State(state): State<AccountState>) -> Response {
    Json(json!({
        "googleClientId": state.google.client_id(),
        "recaptchaSiteKey": state.cfg.recaptcha_site_key,
        "emailDelivery": state.mailer.provider(),
        "dev": state.cfg.dev,
    }))
    .into_response()
}

#[derive(Deserialize)]
pub struct EmailBody {
    pub(crate) email: String,
    /// Token reCAPTCHA v2 (xem `recaptcha.rs`).
    #[serde(default)]
    pub(crate) captcha: Option<String>,
    /// Mã giới thiệu (`?ref=` web đã lưu), giữ kèm mã email để tính khi tài khoản được tạo (xem `referral.rs`).
    #[serde(default, rename = "ref")]
    pub(crate) referral: Option<String>,
}

pub(crate) fn code_hash(email: &str, code: &str) -> Vec<u8> {
    sha256(format!("code:{email}:{code}").as_bytes())
}

pub async fn request_email_code(
    State(state): State<AccountState>,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    body: axum::body::Bytes,
) -> ApiResult<Response> {
    let body: EmailBody = parse_json(&body)?;
    let email = normalize_email(&body.email).ok_or_else(|| ApiError::bad_request("Địa chỉ email không hợp lệ"))?;
    state.limiter.check_api(&format!("esend-ip:{ip}"), state.cfg.limits.email_send_ip)?;
    state.limiter.check_api(&format!("esend-addr:{email}"), state.cfg.limits.email_send_addr)?;
    super::recaptcha::check(&state, body.captcha.as_deref(), &ip).await?;

    let code = random_code();
    let link_token = random_token();
    let now = state.now();
    {
        let (email, ch, lh) = (email.clone(), code_hash(&email, &code), sha256(link_token.as_bytes()));
        let referral = body.referral.as_deref().and_then(super::referral::normalize_code);
        state
            .db
            .call(move |c| {
                c.execute(
                    "INSERT INTO login_codes (email, purpose, code_hash, link_hash, expires, attempts, referral) VALUES (?1, 'login', ?2, ?3, ?4, 0, ?5)
                     ON CONFLICT(email, purpose) DO UPDATE SET code_hash = ?2, link_hash = ?3, expires = ?4, attempts = 0,
                         referral = COALESCE(?5, referral)",
                    params![email, ch, lh, now + CODE_TTL_MS, referral],
                )?;
                Ok(())
            })
            .await?;
    }
    let link = format!("{}/api/auth/email/link?token={}", state.cfg.public_url, percent_encode(&link_token));
    let mail = super::mail_templates::login_code(&code, &link, &state.cfg.public_url);
    if state.mailer.delivers() {
        if let Err(e) = state.mailer.send_mail(&email, &mail).await {
            eprintln!("gửi mã đăng nhập lỗi: {e}");
            let em = email.clone();
            let _ = state
                .db
                .call(move |c| Ok(c.execute("DELETE FROM login_codes WHERE email = ?1 AND purpose = 'login'", [em])?))
                .await;
            return Err(ApiError::new(StatusCode::BAD_GATEWAY, "Không gửi được email, hãy thử lại sau"));
        }
        if state.cfg.dev {
            eprintln!("[dev] mã đăng nhập {email}: {code} — {link}");
        }
    } else {
        // Chưa cấu hình provider: in ra log để quản trị / người phát triển đăng nhập được.
        eprintln!("[không có provider email] mã đăng nhập {email}: {code} — {link}");
    }
    let mut out = json!({ "ok": true });
    if state.cfg.dev {
        out["devCode"] = json!(code);
    }
    Ok(Json(out).into_response())
}

#[derive(Deserialize)]
pub struct VerifyBody {
    email: String,
    code: String,
    #[serde(default)]
    force: bool,
    /// "login" (mặc định) hoặc "signup" (mã gửi bởi `POST /api/auth/signup`; xác nhận xong thì đặt mật khẩu).
    #[serde(default)]
    purpose: Option<String>,
    /// Mã giới thiệu (xem `referral.rs`); không có thì dùng mã lưu kèm khi xin mã email.
    #[serde(default, rename = "ref")]
    referral: Option<String>,
}

pub(crate) enum VerifyOutcome {
    /// token, người dùng, tài khoản vừa được tạo
    Ok(String, User, bool),
    Wrong(i64),
    Expired,
    TooMany,
    DeviceLimit(usize),
}

pub async fn verify_email_code(
    State(state): State<AccountState>,
    headers: HeaderMap,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    body: axum::body::Bytes,
) -> ApiResult<Response> {
    let body: VerifyBody = parse_json(&body)?;
    let force = body.force;
    let referral = body.referral;
    let purpose = match body.purpose.as_deref() {
        None | Some("login") => "login",
        Some("signup") => "signup",
        Some(_) => return Err(ApiError::bad_request("purpose không hợp lệ")),
    };
    state.limiter.check_api(&format!("everify-ip:{ip}"), state.cfg.limits.email_verify_ip)?;
    let email = normalize_email(&body.email).ok_or_else(|| ApiError::bad_request("Địa chỉ email không hợp lệ"))?;
    let code: String = body.code.chars().filter(|c| !c.is_whitespace()).collect();
    let now = state.now();
    let ttl = state.cfg.session_days * 86_400_000;
    let ua = headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let dev_id = headers.get("x-device-id").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let ip_str = ip.to_string();
    let outcome = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let out = match check_code(&tx, &email, purpose, &code, now)? {
                CodeCheck::Ok { password_hash, name } => {
                    let user = upsert_user_by_email(&tx, &email, now)?;
                    let is_new = user.created == now;
                    apply_signup(&tx, &user.id, password_hash.as_deref(), name.as_deref())?;
                    if is_new {
                        let r = match referral {
                            Some(r) => Some(r),
                            None => super::referral::stored_for_code(&tx, &email, purpose)?,
                        };
                        super::referral::record_signup(&tx, &user.id, r.as_deref(), now)?;
                    }
                    let user = load_user(&tx, &user.id)?;
                    match create_session(&tx, &user.id, now, ttl, ua.as_deref(), Some(&ip_str), dev_id.as_deref(), force)? {
                        Ok(token) => {
                            tx.execute("DELETE FROM login_codes WHERE email = ?1 AND purpose = ?2", params![email, purpose])?;
                            VerifyOutcome::Ok(token, user, is_new)
                        }
                        Err(count) => VerifyOutcome::DeviceLimit(count),
                    }
                }
                CodeCheck::Wrong(left) => VerifyOutcome::Wrong(left),
                CodeCheck::Expired => VerifyOutcome::Expired,
                CodeCheck::TooMany => VerifyOutcome::TooMany,
            };
            tx.commit()?;
            Ok(out)
        })
        .await?;
    match outcome {
        VerifyOutcome::Ok(token, user, is_new) => {
            eprintln!("đăng nhập bằng mã email: user {}", user.id);
            if is_new {
                send_welcome(&state, &user);
            }
            Ok(login_response(&state, token, user))
        }
        VerifyOutcome::Wrong(left) => Err(code_error(CodeError::Wrong(left))),
        VerifyOutcome::Expired => Err(code_error(CodeError::Expired)),
        VerifyOutcome::TooMany => Err(code_error(CodeError::TooMany)),
        VerifyOutcome::DeviceLimit(count) => Err(device_limit_error(count)),
    }
}

#[derive(Deserialize)]
pub struct LinkQuery {
    token: Option<String>,
}

/// Link trong email: đổi lấy phiên (cookie) rồi chuyển về trang web.
pub async fn email_link(
    State(state): State<AccountState>,
    headers: HeaderMap,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    Query(q): Query<LinkQuery>,
) -> Response {
    let base = state.cfg.public_url.clone();
    let fail = || Redirect::to(&format!("{base}/?login=expired")).into_response();
    if state.limiter.check(&format!("everify-ip:{ip}"), state.cfg.limits.email_verify_ip).is_err() {
        return fail();
    }
    let Some(token) = q.token.filter(|t| !t.is_empty() && t.len() < 200) else { return fail() };
    let hash = sha256(token.as_bytes());
    let now = state.now();
    let ttl = state.cfg.session_days * 86_400_000;
    let ua = headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let dev_id = headers.get("x-device-id").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let ip_str = ip.to_string();
    let res = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            type LinkRow = (String, String, Option<String>, Option<String>, Option<String>);
            let row: Option<LinkRow> = tx
                .query_row(
                    "SELECT email, purpose, password_hash, name, referral FROM login_codes
                     WHERE link_hash = ?1 AND expires > ?2 AND purpose IN ('login', 'signup')",
                    params![hash, now],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .optional()?;
            let Some((email, purpose, pw, name, referral)) = row else { return Ok(None) };
            tx.execute("DELETE FROM login_codes WHERE email = ?1 AND purpose = ?2", params![email, purpose])?;
            let user = upsert_user_by_email(&tx, &email, now)?;
            let is_new = user.created == now;
            apply_signup(&tx, &user.id, pw.as_deref(), name.as_deref())?;
            if is_new {
                super::referral::record_signup(&tx, &user.id, referral.as_deref(), now)?;
            }
            let user = load_user(&tx, &user.id)?;
            let session_res = create_session(&tx, &user.id, now, ttl, ua.as_deref(), Some(&ip_str), dev_id.as_deref(), true)?;
            let token = session_res.expect("force=true always succeeds");
            tx.commit()?;
            Ok(Some((token, user, is_new)))
        })
        .await;
    match res {
        Ok(Some((token, user, is_new))) => {
            eprintln!("đăng nhập bằng link email: user {}", user.id);
            if is_new {
                send_welcome(&state, &user);
            }
            let mut r = Redirect::to(&format!("{}/?login=ok", state.cfg.public_url)).into_response();
            r.headers_mut().insert(header::SET_COOKIE, session_cookie(&state, &token));
            r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            r
        }
        _ => fail(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleBody {
    id_token: String,
    #[serde(default)]
    force: bool,
    /// Mã giới thiệu (xem `referral.rs`), chỉ tính khi lần đăng nhập Google này tạo tài khoản mới.
    #[serde(default, rename = "ref")]
    referral: Option<String>,
}

pub async fn google(
    State(state): State<AccountState>,
    headers: HeaderMap,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    body: axum::body::Bytes,
) -> ApiResult<Response> {
    let body: GoogleBody = parse_json(&body)?;
    let force = body.force;
    let referral = body.referral;
    state.limiter.check_api(&format!("google-ip:{ip}"), state.cfg.limits.google_ip)?;
    let id = state.google.verify(&body.id_token).await?;
    let now = state.now();
    let ttl = state.cfg.session_days * 86_400_000;
    let ua = headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let dev_id = headers.get("x-device-id").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let ip_str = ip.to_string();
    let res = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let by_sub: Option<String> =
                tx.query_row("SELECT id FROM users WHERE google_sub = ?1", [&id.sub], |r| r.get(0)).optional()?;
            let user_id = match by_sub {
                Some(uid) => uid,
                None => {
                    let user = upsert_user_by_email(&tx, &id.email, now)?;
                    tx.execute("UPDATE users SET google_sub = ?1 WHERE id = ?2", params![id.sub, user.id])?;
                    user.id
                }
            };
            if let Some(name) = &id.name {
                tx.execute("UPDATE users SET name = ?1 WHERE id = ?2 AND name IS NULL", params![name, user_id])?;
            }
            let user = load_user(&tx, &user_id)?;
            if user.created == now {
                super::referral::record_signup(&tx, &user.id, referral.as_deref(), now)?;
            }
            let session_res = create_session(&tx, &user.id, now, ttl, ua.as_deref(), Some(&ip_str), dev_id.as_deref(), force)?;
            match session_res {
                Ok(token) => {
                    tx.commit()?;
                    // Tài khoản vừa tạo trong giao dịch này (đăng nhập Google lần đầu).
                    let is_new = user.created == now;
                    Ok(Ok((token, user, is_new)))
                }
                Err(count) => Ok(Err(count)),
            }
        })
        .await?;

    match res {
        Ok((token, user, is_new)) => {
            eprintln!("đăng nhập Google: user {}", user.id);
            if is_new {
                send_welcome(&state, &user);
            }
            Ok(login_response(&state, token, user))
        }
        Err(count) => Err(device_limit_error(count)),
    }
}

pub async fn me(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Json<User>> {
    let id = user.id.clone();
    Ok(Json(state.db.call(move |c| Ok(load_user(c, &id)?)).await?))
}

pub async fn logout(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Response> {
    let h = user.token_hash.clone();
    state.db.call(move |c| Ok(c.execute("DELETE FROM sessions WHERE token_hash = ?1", [h])?)).await?;
    Ok(([(header::SET_COOKIE, clear_cookie())], StatusCode::NO_CONTENT).into_response())
}

/// Xoá tài khoản + mọi dữ liệu: phiên, bài (kèm lịch sử, link chia sẻ, lời mời), tiến độ, lời mời mình nhận,
/// tên mình trong lịch sử bài của người khác. Đơn mua Pro được giữ (bỏ liên kết) vì là chứng từ thanh toán.
pub async fn delete_me(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Response> {
    let (id, email) = (user.id.clone(), user.email.clone());
    state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            tx.execute("DELETE FROM collaborators WHERE email = ?1", [&email])?;
            tx.execute("UPDATE piece_history SET author = NULL WHERE author = ?1", [&id])?;
            tx.execute("DELETE FROM login_codes WHERE email = ?1", [&email])?;
            // ON DELETE CASCADE: sessions, pieces → (piece_history, shares, collaborators), progress,
            // classes → (class_members, class_assignments), class_members của mình ở lớp người khác.
            // ON DELETE SET NULL: orders — đơn mua giữ lại làm chứng từ (kèm email lúc mua), không còn gắn tài khoản.
            // trial_history (băm email) không gắn tài khoản nên còn lại: đăng ký lại không được dùng thử lần nữa.
            tx.execute("DELETE FROM users WHERE id = ?1", [&id])?;
            tx.commit()?;
            Ok(())
        })
        .await?;
    eprintln!("đã xoá tài khoản {}", user.id);
    Ok(([(header::SET_COOKIE, clear_cookie())], StatusCode::NO_CONTENT).into_response())
}

/// Đọc JSON từ body, lỗi → 400 `{ error }` (thay vì lỗi văn bản thuần của extractor `Json`).
pub fn parse_json<T: serde::de::DeserializeOwned>(body: &[u8]) -> ApiResult<T> {
    serde_json::from_slice(body).map_err(|e| ApiError::bad_request(format!("Dữ liệu gửi lên không hợp lệ: {e}")))
}

// ─────────────────────────────── Dùng chung với auth_password.rs ───────────────────────────────

pub(crate) fn device_limit_error(count: usize) -> ApiError {
    ApiError::bad_request(
        "Tài khoản đã đăng nhập trên tối đa 3 thiết bị. Vui lòng đăng xuất ở thiết bị khác trước khi đăng nhập mới.",
    )
    .with("devicesLimitReached", json!(true))
    .with("maxDevices", json!(MAX_ACTIVE_DEVICES))
    .with("activeDevices", json!(count))
}

pub(crate) enum CodeCheck {
    Ok { password_hash: Option<String>, name: Option<String> },
    Wrong(i64),
    Expired,
    TooMany,
}

/// Kiểm mã 6 số của `(email, purpose)`: đếm lần sai, hết hạn / sai quá nhiều thì xoá. Không xoá khi đúng (người gọi
/// xoá sau khi tạo phiên xong, để lỗi giới hạn thiết bị không làm mất mã).
pub(crate) fn check_code(c: &Connection, email: &str, purpose: &str, code: &str, now: i64) -> rusqlite::Result<CodeCheck> {
    type Row = (Vec<u8>, i64, i64, Option<String>, Option<String>);
    let row: Option<Row> = c
        .query_row(
            "SELECT code_hash, expires, attempts, password_hash, name FROM login_codes WHERE email = ?1 AND purpose = ?2",
            params![email, purpose],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let del = |c: &Connection| c.execute("DELETE FROM login_codes WHERE email = ?1 AND purpose = ?2", params![email, purpose]);
    Ok(match row {
        None => CodeCheck::Expired,
        Some((_, expires, ..)) if expires <= now => {
            del(c)?;
            CodeCheck::Expired
        }
        Some((_, _, attempts, ..)) if attempts >= MAX_ATTEMPTS => {
            del(c)?;
            CodeCheck::TooMany
        }
        Some((hash, _, attempts, password_hash, name)) => {
            if hash == code_hash(email, code) {
                CodeCheck::Ok { password_hash, name }
            } else if attempts + 1 >= MAX_ATTEMPTS {
                del(c)?;
                CodeCheck::TooMany
            } else {
                c.execute(
                    "UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?1 AND purpose = ?2",
                    params![email, purpose],
                )?;
                CodeCheck::Wrong(MAX_ATTEMPTS - attempts - 1)
            }
        }
    })
}

/// Hoàn tất đăng ký (mã / link đã xác nhận email): đặt mật khẩu đang chờ và tên (nếu chưa có).
fn apply_signup(c: &Connection, user_id: &str, password_hash: Option<&str>, name: Option<&str>) -> rusqlite::Result<()> {
    if let Some(h) = password_hash {
        c.execute("UPDATE users SET password_hash = ?1 WHERE id = ?2", params![h, user_id])?;
    }
    if let Some(n) = name {
        c.execute("UPDATE users SET name = ?1 WHERE id = ?2 AND name IS NULL", params![n, user_id])?;
    }
    Ok(())
}
