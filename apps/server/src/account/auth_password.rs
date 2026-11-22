//! Mật khẩu: đăng ký (email + mật khẩu, xác nhận bằng mã), đăng nhập bằng mật khẩu, quên / đặt lại / đổi mật khẩu.
//! Mã email dùng chung bảng `login_codes` với đăng nhập bằng mã, phân biệt bằng cột `purpose`
//! (`login` / `signup` / `reset`).

use axum::Extension;
use axum::Json;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::json;

use super::AccountState;
use super::auth::{
    AuthUser, CodeCheck, EmailBody, User, VerifyOutcome, check_code, code_hash, create_session, device_limit_error,
    load_user, login_response, parse_json,
};
use super::error::{ApiError, ApiResult};
use super::limit::ClientIp;
use super::password;
use super::util::{normalize_email, percent_encode, random_code, random_token, sha256};

const CODE_TTL_MS: i64 = 15 * 60 * 1000;

/// Lưu mã + link mới cho `(email, purpose)` rồi gửi thư. Trả mã (để trả `devCode` khi PIEM_DEV).
#[allow(clippy::too_many_arguments)]
async fn issue_code(
    state: &AccountState,
    email: &str,
    purpose: &'static str,
    password_hash: Option<String>,
    name: Option<String>,
    subject: impl Fn(&str) -> String,
    body: impl Fn(&str, &str) -> String,
    link_of: impl Fn(&str) -> String,
) -> ApiResult<String> {
    let code = random_code();
    let link_token = random_token();
    let now = state.now();
    {
        let (email, ch, lh) = (email.to_string(), code_hash(email, &code), sha256(link_token.as_bytes()));
        state
            .db
            .call(move |c| {
                c.execute(
                    "INSERT INTO login_codes (email, purpose, code_hash, link_hash, expires, attempts, password_hash, name)
                     VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)
                     ON CONFLICT(email, purpose) DO UPDATE SET code_hash = ?3, link_hash = ?4, expires = ?5, attempts = 0,
                         password_hash = ?6, name = ?7",
                    params![email, purpose, ch, lh, now + CODE_TTL_MS, password_hash, name],
                )?;
                Ok(())
            })
            .await?;
    }
    let link = link_of(&link_token);
    if state.mailer.delivers() {
        if let Err(e) = state.mailer.send(email, &subject(&code), body(&code, &link)).await {
            eprintln!("gửi thư ({purpose}) lỗi: {e}");
            let em = email.to_string();
            let _ = state
                .db
                .call(move |c| Ok(c.execute("DELETE FROM login_codes WHERE email = ?1 AND purpose = ?2", params![em, purpose])?))
                .await;
            return Err(ApiError::new(StatusCode::BAD_GATEWAY, "Không gửi được email, hãy thử lại sau"));
        }
        if state.cfg.dev {
            eprintln!("[dev] mã {purpose} {email}: {code} — {link}");
        }
    } else {
        eprintln!("[không có provider email] mã {purpose} {email}: {code} — {link}");
    }
    Ok(code)
}

fn ok_with_dev_code(state: &AccountState, code: Option<String>) -> Response {
    let mut out = json!({ "ok": true });
    if let (true, Some(code)) = (state.cfg.dev, code) {
        out["devCode"] = json!(code);
    }
    Json(out).into_response()
}

fn clean_name(name: Option<String>) -> Option<String> {
    name.map(|n| n.trim().chars().take(80).collect::<String>()).filter(|n| !n.is_empty())
}

fn client_info(headers: &HeaderMap) -> (Option<String>, Option<String>) {
    let ua = headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let dev_id = headers.get("x-device-id").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    (ua, dev_id)
}

#[derive(Deserialize)]
pub struct SignupBody {
    email: String,
    password: String,
    #[serde(default)]
    name: Option<String>,
}

/// `POST /api/auth/signup` — đăng ký bằng email + mật khẩu: gửi mã xác nhận; nhập mã ở
/// `POST /api/auth/email/verify` (`purpose: "signup"`) hoặc bấm link trong thư thì tài khoản được tạo / đặt mật khẩu.
/// Email đã có tài khoản nhưng chưa có mật khẩu (đăng nhập bằng mã / Google) cũng đăng ký được: xác nhận email xong là
/// đặt mật khẩu cho tài khoản đó.
pub async fn signup(
    State(state): State<AccountState>,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    body: axum::body::Bytes,
) -> ApiResult<Response> {
    let body: SignupBody = parse_json(&body)?;
    let email = normalize_email(&body.email).ok_or_else(|| ApiError::bad_request("Địa chỉ email không hợp lệ"))?;
    password::validate(&body.password)?;
    state.limiter.check_api(&format!("esend-ip:{ip}"), state.cfg.limits.email_send_ip)?;
    state.limiter.check_api(&format!("esend-addr:{email}"), state.cfg.limits.email_send_addr)?;
    let em = email.clone();
    let has_password: bool = state
        .db
        .call(move |c| {
            Ok(c.query_row("SELECT password_hash IS NOT NULL FROM users WHERE email = ?1", [em], |r| r.get(0))
                .optional()?
                .unwrap_or(false))
        })
        .await?;
    if has_password {
        return Err(ApiError::new(StatusCode::CONFLICT, "Email này đã có tài khoản — hãy đăng nhập hoặc dùng Quên mật khẩu")
            .with("code", json!("account_exists")));
    }
    let hash = password::hash(body.password).await?;
    let public = state.cfg.public_url.clone();
    let code = issue_code(
        &state,
        &email,
        "signup",
        Some(hash),
        clean_name(body.name),
        |code| format!("Mã xác nhận đăng ký PiEm: {code}"),
        |code, link| {
            format!(
                "Chào mừng bạn đến với PiEm!\n\nMã xác nhận đăng ký: {code}\n\n\
                 Hoặc bấm vào link sau để hoàn tất đăng ký trên trình duyệt này:\n{link}\n\n\
                 Mã và link hết hạn sau 15 phút. Nếu bạn không đăng ký PiEm, hãy bỏ qua thư này.\n\n---\n\
                 Welcome to PiEm! Your sign-up confirmation code: {code}\n\
                 Or open the link above. The code and link expire in 15 minutes. If you didn't sign up, ignore this email.\n"
            )
        },
        |token| format!("{public}/api/auth/email/link?token={}", percent_encode(token)),
    )
    .await?;
    Ok(ok_with_dev_code(&state, Some(code)))
}

#[derive(Deserialize)]
pub struct PasswordLoginBody {
    email: String,
    password: String,
    #[serde(default)]
    force: bool,
}

/// `POST /api/auth/password` — đăng nhập bằng email + mật khẩu.
pub async fn password_login(
    State(state): State<AccountState>,
    headers: HeaderMap,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    body: axum::body::Bytes,
) -> ApiResult<Response> {
    let body: PasswordLoginBody = parse_json(&body)?;
    let email = normalize_email(&body.email).ok_or_else(|| ApiError::bad_request("Địa chỉ email không hợp lệ"))?;
    state.limiter.check_api(&format!("pw-ip:{ip}"), state.cfg.limits.password_ip)?;
    state.limiter.check_api(&format!("pw-addr:{email}"), state.cfg.limits.password_addr)?;
    let em = email.clone();
    let row: Option<(String, Option<String>)> = state
        .db
        .call(move |c| {
            Ok(c.query_row("SELECT id, password_hash FROM users WHERE email = ?1", [em], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?)
        })
        .await?;
    let (uid, phc) = match row {
        Some((id, h)) => (Some(id), h),
        None => (None, None),
    };
    let no_password = uid.is_some() && phc.is_none();
    if !password::verify(body.password, phc).await? {
        if no_password {
            return Err(ApiError::bad_request(
                "Tài khoản này chưa đặt mật khẩu — đăng nhập bằng mã email hoặc Google, hoặc dùng Quên mật khẩu để đặt",
            )
            .with("code", json!("no_password")));
        }
        return Err(ApiError::bad_request("Email hoặc mật khẩu không đúng").with("code", json!("bad_credentials")));
    }
    let uid = uid.expect("mật khẩu đúng ⇒ có tài khoản");
    let now = state.now();
    let ttl = state.cfg.session_days * 86_400_000;
    let (ua, dev_id) = client_info(&headers);
    let ip_str = ip.to_string();
    let force = body.force;
    let res = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let user = load_user(&tx, &uid)?;
            let r = create_session(&tx, &uid, now, ttl, ua.as_deref(), Some(&ip_str), dev_id.as_deref(), force)?;
            tx.commit()?;
            Ok(r.map(|t| (t, user)))
        })
        .await?;
    match res {
        Ok((token, user)) => {
            eprintln!("đăng nhập bằng mật khẩu: user {}", user.id);
            Ok(login_response(&state, token, user))
        }
        Err(count) => Err(device_limit_error(count)),
    }
}

/// `POST /api/auth/password/forgot` — gửi mã + link đặt lại mật khẩu. Luôn trả `{ ok: true }` (không lộ email nào có
/// tài khoản).
pub async fn forgot_password(
    State(state): State<AccountState>,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    body: axum::body::Bytes,
) -> ApiResult<Response> {
    let body: EmailBody = parse_json(&body)?;
    let email = normalize_email(&body.email).ok_or_else(|| ApiError::bad_request("Địa chỉ email không hợp lệ"))?;
    state.limiter.check_api(&format!("esend-ip:{ip}"), state.cfg.limits.email_send_ip)?;
    state.limiter.check_api(&format!("esend-addr:{email}"), state.cfg.limits.email_send_addr)?;
    let em = email.clone();
    let exists: bool = state
        .db
        .call(move |c| Ok(c.query_row("SELECT 1 FROM users WHERE email = ?1", [em], |_| Ok(true)).optional()?.is_some()))
        .await?;
    if !exists {
        return Ok(ok_with_dev_code(&state, None));
    }
    let public = state.cfg.public_url.clone();
    let em = email.clone();
    let code = issue_code(
        &state,
        &email,
        "reset",
        None,
        None,
        |code| format!("Đặt lại mật khẩu PiEm: {code}"),
        |code, link| {
            format!(
                "Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu tài khoản PiEm.\n\nMã đặt lại mật khẩu: {code}\n\n\
                 Hoặc mở link sau để đặt mật khẩu mới:\n{link}\n\n\
                 Mã và link hết hạn sau 15 phút. Nếu bạn không yêu cầu, hãy bỏ qua thư này — mật khẩu không đổi.\n\n---\n\
                 Your PiEm password reset code: {code}\n\
                 Or open the link above to choose a new password. It expires in 15 minutes. If you didn't ask, ignore this email.\n"
            )
        },
        |token| format!("{public}/account/reset?email={}&token={}", percent_encode(&em), percent_encode(token)),
    )
    .await?;
    Ok(ok_with_dev_code(&state, Some(code)))
}

#[derive(Deserialize)]
pub struct ResetBody {
    email: String,
    #[serde(default)]
    code: Option<String>,
    /// Token trong link của thư (thay cho mã).
    #[serde(default)]
    token: Option<String>,
    password: String,
    #[serde(default)]
    force: bool,
}

/// `POST /api/auth/password/reset` — mã (hoặc token của link) + mật khẩu mới → đặt mật khẩu, đăng xuất mọi thiết bị,
/// đăng nhập ở đây.
pub async fn reset_password(
    State(state): State<AccountState>,
    headers: HeaderMap,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    body: axum::body::Bytes,
) -> ApiResult<Response> {
    let body: ResetBody = parse_json(&body)?;
    let email = normalize_email(&body.email).ok_or_else(|| ApiError::bad_request("Địa chỉ email không hợp lệ"))?;
    state.limiter.check_api(&format!("everify-ip:{ip}"), state.cfg.limits.email_verify_ip)?;
    password::validate(&body.password)?;
    let code: Option<String> = body.code.map(|c| c.chars().filter(|c| !c.is_whitespace()).collect());
    let token_hash = body.token.filter(|t| !t.is_empty() && t.len() < 200).map(|t| sha256(t.as_bytes()));
    if code.is_none() && token_hash.is_none() {
        return Err(ApiError::bad_request("Thiếu mã xác nhận"));
    }
    let hash = password::hash(body.password).await?;
    let now = state.now();
    let ttl = state.cfg.session_days * 86_400_000;
    let (ua, dev_id) = client_info(&headers);
    let ip_str = ip.to_string();
    let force = body.force;
    let outcome = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let check = match (&code, &token_hash) {
                (Some(code), _) => check_code(&tx, &email, "reset", code, now)?,
                (None, Some(th)) => {
                    let ok = tx
                        .query_row(
                            "SELECT 1 FROM login_codes WHERE email = ?1 AND purpose = 'reset' AND link_hash = ?2 AND expires > ?3",
                            params![email, th, now],
                            |_| Ok(()),
                        )
                        .optional()?
                        .is_some();
                    if ok { CodeCheck::Ok { password_hash: None, name: None } } else { CodeCheck::Expired }
                }
                (None, None) => CodeCheck::Expired,
            };
            let out = match check {
                CodeCheck::Ok { .. } => {
                    let uid: Option<String> =
                        tx.query_row("SELECT id FROM users WHERE email = ?1", [&email], |r| r.get(0)).optional()?;
                    match uid {
                        None => VerifyOutcome::Expired,
                        Some(uid) => {
                            tx.execute("UPDATE users SET password_hash = ?1 WHERE id = ?2", params![hash, uid])?;
                            tx.execute("DELETE FROM sessions WHERE user_id = ?1", [&uid])?;
                            tx.execute("DELETE FROM login_codes WHERE email = ?1", [&email])?;
                            let user = load_user(&tx, &uid)?;
                            match create_session(&tx, &uid, now, ttl, ua.as_deref(), Some(&ip_str), dev_id.as_deref(), force)? {
                                Ok(token) => VerifyOutcome::Ok(token, user),
                                Err(count) => VerifyOutcome::DeviceLimit(count),
                            }
                        }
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
        VerifyOutcome::Ok(token, user) => {
            eprintln!("đặt lại mật khẩu: user {}", user.id);
            Ok(login_response(&state, token, user))
        }
        VerifyOutcome::Wrong(left) => {
            Err(ApiError::bad_request(format!("Mã không đúng (còn {left} lần thử)")).with("attemptsLeft", json!(left)))
        }
        VerifyOutcome::Expired => Err(ApiError::bad_request("Mã hoặc link đã hết hạn, hãy yêu cầu lại")),
        VerifyOutcome::TooMany => Err(ApiError::bad_request("Nhập sai quá nhiều lần, hãy yêu cầu mã mới")),
        VerifyOutcome::DeviceLimit(count) => Err(device_limit_error(count)),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangePasswordBody {
    #[serde(default)]
    current_password: Option<String>,
    new_password: String,
}

/// `PUT /api/me/password` — đặt (lần đầu) hoặc đổi mật khẩu. Đã có mật khẩu thì phải nhập mật khẩu hiện tại. Đăng
/// xuất mọi thiết bị khác.
pub async fn change_password(
    State(state): State<AccountState>,
    user: AuthUser,
    body: axum::body::Bytes,
) -> ApiResult<Json<User>> {
    let body: ChangePasswordBody = parse_json(&body)?;
    password::validate(&body.new_password)?;
    state.limiter.check_api(&format!("pw-addr:{}", user.email), state.cfg.limits.password_addr)?;
    let uid = user.id.clone();
    let current: Option<String> = state
        .db
        .call(move |c| Ok(c.query_row("SELECT password_hash FROM users WHERE id = ?1", [uid], |r| r.get(0))?))
        .await?;
    if current.is_some() {
        let given = body.current_password.unwrap_or_default();
        if !password::verify(given, current).await? {
            return Err(ApiError::bad_request("Mật khẩu hiện tại không đúng").with("code", json!("bad_credentials")));
        }
    }
    let hash = password::hash(body.new_password).await?;
    let (uid, keep) = (user.id.clone(), user.token_hash().to_vec());
    let updated = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            tx.execute("UPDATE users SET password_hash = ?1 WHERE id = ?2", params![hash, uid])?;
            tx.execute("DELETE FROM sessions WHERE user_id = ?1 AND token_hash != ?2", params![uid, keep])?;
            let u = load_user(&tx, &uid)?;
            tx.commit()?;
            Ok(u)
        })
        .await?;
    eprintln!("đổi mật khẩu: user {}", user.id);
    Ok(Json(updated))
}
