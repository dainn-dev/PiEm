//! Push khi app / tab đã đóng: Web Push cho trình duyệt và FCM HTTP v1 cho Android.
//!
//! Khoá bí mật chỉ đọc từ biến môi trường (`PIEM_VAPID_PRIVATE_KEY`, base64url raw EC key) hoặc
//! file service-account (`PIEM_FCM_SERVICE_ACCOUNT`). Không lưu token / khoá vào log.

use std::time::{SystemTime, UNIX_EPOCH};

use axum::Json;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::StatusCode;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use reqwest::Client;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use web_push::{ContentEncoding, HyperWebPushClient, SubscriptionInfo, Urgency, VapidSignatureBuilder, WebPushClient, WebPushMessageBuilder};

use super::AccountState;
use super::auth::{AuthUser, parse_json};
use super::error::{ApiError, ApiResult};

const MAX_ENDPOINT: usize = 2048;
const MAX_KEY: usize = 256;
const MAX_TOKEN: usize = 4096;
const PUSH_TTL: u32 = 7 * 86_400;

#[derive(Deserialize)]
struct WebBody {
    endpoint: String,
    #[serde(default)]
    p256dh: Option<String>,
    #[serde(default)]
    auth: Option<String>,
    #[serde(default)]
    keys: Option<WebKeys>,
}

#[derive(Deserialize)]
struct WebKeys {
    p256dh: String,
    auth: String,
}

#[derive(Deserialize)]
struct FcmBody {
    token: String,
}

#[derive(Clone, Debug)]
pub(crate) struct Subscription {
    pub id: String,
    pub platform: String,
    pub endpoint: String,
    pub p256dh: Option<String>,
    pub auth: Option<String>,
}

#[derive(Serialize)]
struct JwtClaims<'a> {
    iss: &'a str,
    scope: &'a str,
    aud: &'a str,
    iat: i64,
    exp: i64,
}

#[derive(Deserialize)]
struct ServiceAccount {
    project_id: String,
    client_email: String,
    private_key: String,
    token_uri: Option<String>,
}

#[derive(Debug)]
pub struct PushError {
    pub permanent: bool,
    pub message: String,
}

impl PushError {
    fn permanent(message: impl Into<String>) -> Self {
        Self { permanent: true, message: message.into() }
    }

    fn temporary(message: impl Into<String>) -> Self {
        Self { permanent: false, message: message.into() }
    }
}

fn check_text(value: &str, max: usize, label: &str) -> ApiResult<()> {
    if value.is_empty() || value.chars().count() > max || value.chars().any(|c| c.is_control()) {
        return Err(ApiError::bad_request(format!("{label} không hợp lệ")));
    }
    Ok(())
}

fn web_parts(body: WebBody) -> ApiResult<(String, String, String)> {
    check_text(&body.endpoint, MAX_ENDPOINT, "Endpoint")?;
    if !body.endpoint.starts_with("https://") {
        return Err(ApiError::bad_request("Endpoint Web Push phải bắt đầu bằng https://"));
    }
    let (p256dh, auth) = match (body.p256dh, body.auth, body.keys) {
        (Some(p), Some(a), _) => (p, a),
        (_, _, Some(k)) => (k.p256dh, k.auth),
        _ => return Err(ApiError::bad_request("Thiếu khoá Web Push")),
    };
    check_text(&p256dh, MAX_KEY, "Khoá p256dh")?;
    check_text(&auth, MAX_KEY, "Khoá auth")?;
    Ok((body.endpoint, p256dh, auth))
}

pub async fn vapid_public_key(State(state): State<AccountState>) -> ApiResult<Json<Value>> {
    let Some(private) = state.cfg.vapid_private_key.as_deref() else {
        return Ok(Json(json!({ "publicKey": null })));
    };
    let builder = VapidSignatureBuilder::from_base64_no_sub(private)
        .map_err(|e| ApiError::internal(format!("VAPID key không hợp lệ: {e}")))?;
    Ok(Json(json!({ "publicKey": URL_SAFE_NO_PAD.encode(builder.get_public_key()) })))
}

pub async fn register_web(State(state): State<AccountState>, user: AuthUser, body: Bytes) -> ApiResult<Json<Value>> {
    let body = parse_json::<WebBody>(&body)?;
    let (endpoint, p256dh, auth) = web_parts(body)?;
    let now = state.now();
    state
        .db
        .call(move |c| {
            c.execute(
                "INSERT INTO push_subscriptions (id, user_id, platform, endpoint, p256dh, auth, created, updated)
                 VALUES (?1, ?2, 'web', ?3, ?4, ?5, ?6, ?6)
                 ON CONFLICT(user_id, platform, endpoint) DO UPDATE SET p256dh = ?4, auth = ?5, updated = ?6",
                params![format!("push_{}", uuid::Uuid::new_v4().simple()), user.id, endpoint, p256dh, auth, now],
            )?;
            Ok(())
        })
        .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn remove_web(State(state): State<AccountState>, user: AuthUser, body: Bytes) -> ApiResult<StatusCode> {
    let body = parse_json::<WebBody>(&body)?;
    check_text(&body.endpoint, MAX_ENDPOINT, "Endpoint")?;
    state.db.call(move |c| Ok(c.execute("DELETE FROM push_subscriptions WHERE user_id = ?1 AND platform = 'web' AND endpoint = ?2", params![user.id, body.endpoint])?)).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn register_fcm(State(state): State<AccountState>, user: AuthUser, body: Bytes) -> ApiResult<Json<Value>> {
    let body = parse_json::<FcmBody>(&body)?;
    check_text(&body.token, MAX_TOKEN, "FCM token")?;
    let now = state.now();
    state
        .db
        .call(move |c| {
            c.execute(
                "INSERT INTO push_subscriptions (id, user_id, platform, endpoint, created, updated)
                 VALUES (?1, ?2, 'fcm', ?3, ?4, ?4)
                 ON CONFLICT(user_id, platform, endpoint) DO UPDATE SET updated = ?4",
                params![format!("push_{}", uuid::Uuid::new_v4().simple()), user.id, body.token, now],
            )?;
            Ok(())
        })
        .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn remove_fcm(State(state): State<AccountState>, user: AuthUser, body: Bytes) -> ApiResult<StatusCode> {
    let body = parse_json::<FcmBody>(&body)?;
    check_text(&body.token, MAX_TOKEN, "FCM token")?;
    state.db.call(move |c| Ok(c.execute("DELETE FROM push_subscriptions WHERE user_id = ?1 AND platform = 'fcm' AND endpoint = ?2", params![user.id, body.token])?)).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) fn subscriptions(c: &Connection, uid: &str) -> rusqlite::Result<Vec<Subscription>> {
    let mut st = c.prepare("SELECT id, platform, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?1")?;
    st.query_map([uid], |r| {
        Ok(Subscription { id: r.get(0)?, platform: r.get(1)?, endpoint: r.get(2)?, p256dh: r.get(3)?, auth: r.get(4)? })
    })?.collect()
}

fn now_s() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

async fn send_web(state: &AccountState, sub: &Subscription, payload: &[u8]) -> Result<(), PushError> {
    let Some(private) = state.cfg.vapid_private_key.as_deref() else {
        return Err(PushError::temporary("chưa cấu hình PIEM_VAPID_PRIVATE_KEY"));
    };
    let (Some(p256dh), Some(auth)) = (sub.p256dh.as_deref(), sub.auth.as_deref()) else {
        return Err(PushError::permanent("subscription Web Push thiếu khoá mã hoá"));
    };
    let info = SubscriptionInfo::new(sub.endpoint.clone(), p256dh.to_string(), auth.to_string());
    let mut signature = VapidSignatureBuilder::from_base64_no_sub(private)
        .map_err(|e| PushError::temporary(format!("VAPID key lỗi: {e}")))?
        .add_sub_info(&info);
    signature.add_claim("sub", state.cfg.vapid_subject.clone());
    let mut message = WebPushMessageBuilder::new(&info);
    message.set_ttl(PUSH_TTL);
    message.set_urgency(Urgency::High);
    message.set_payload(ContentEncoding::Aes128Gcm, payload);
    message.set_vapid_signature(signature.build().map_err(|e| PushError::temporary(format!("ký Web Push lỗi: {e}")))?);
    HyperWebPushClient::new()
        .map_err(|e| PushError::temporary(format!("tạo Web Push client lỗi: {e}")))?
        .send(message.build().map_err(|e| PushError::permanent(format!("mã hoá Web Push lỗi: {e}")))?)
        .await
        .map_err(|e| {
            let text = e.to_string();
            let permanent = text.contains("410") || text.contains("404") || text.contains("InvalidSubscription");
            PushError { permanent, message: text }
        })
}

async fn fcm_access_token(sa: &ServiceAccount) -> Result<String, PushError> {
    let key = EncodingKey::from_rsa_pem(sa.private_key.as_bytes()).map_err(|e| PushError::temporary(format!("FCM private key lỗi: {e}")))?;
    let now = now_s();
    let claims = JwtClaims { iss: &sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 };
    let assertion = encode(&Header::new(Algorithm::RS256), &claims, &key).map_err(|e| PushError::temporary(format!("ký FCM JWT lỗi: {e}")))?;
    let client = Client::new();
    let uri = sa.token_uri.as_deref().unwrap_or("https://oauth2.googleapis.com/token");
    let response = client.post(uri).form(&[("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"), ("assertion", assertion.as_str())]).send().await
        .map_err(|e| PushError::temporary(format!("FCM OAuth lỗi: {e}")))?;
    let status = response.status();
    let body: Value = response.json().await.map_err(|e| PushError::temporary(format!("đọc FCM OAuth lỗi: {e}")))?;
    if !status.is_success() {
        return Err(PushError::temporary(format!("FCM OAuth HTTP {status}: {}", body["error"].as_str().unwrap_or("unknown"))));
    }
    body["access_token"].as_str().map(str::to_string).ok_or_else(|| PushError::temporary("FCM OAuth không trả access token"))
}

async fn send_fcm(state: &AccountState, sub: &Subscription, payload: &Value) -> Result<(), PushError> {
    let Some(path) = state.cfg.fcm_service_account.as_ref() else {
        return Err(PushError::temporary("chưa cấu hình PIEM_FCM_SERVICE_ACCOUNT"));
    };
    let raw = std::fs::read(path).map_err(|e| PushError::temporary(format!("đọc FCM service account lỗi: {e}")))?;
    let sa: ServiceAccount = serde_json::from_slice(&raw).map_err(|e| PushError::temporary(format!("FCM service account JSON lỗi: {e}")))?;
    let access = fcm_access_token(&sa).await?;
    let title = payload["title"].as_str().unwrap_or("PiEm");
    let body = payload["body"].as_str().unwrap_or("");
    let data = json!({ "notificationId": payload["id"].as_str().unwrap_or(""), "action": payload["action"].to_string() });
    let response = Client::new().post(format!("https://fcm.googleapis.com/v1/projects/{}/messages:send", sa.project_id))
        .bearer_auth(access)
        .json(&json!({ "message": { "token": sub.endpoint, "notification": { "title": title, "body": body }, "data": data } }))
        .send().await.map_err(|e| PushError::temporary(format!("FCM gửi lỗi: {e}")))?;
    let status = response.status();
    if status.is_success() { return Ok(()); }
    let text = response.text().await.unwrap_or_default();
    let permanent = status == StatusCode::NOT_FOUND || status == StatusCode::BAD_REQUEST && (text.contains("UNREGISTERED") || text.contains("INVALID_ARGUMENT"));
    Err(PushError { permanent, message: format!("FCM HTTP {status}: {}", text.chars().take(300).collect::<String>()) })
}

pub(crate) async fn send(state: &AccountState, sub: &Subscription, payload: &Value) -> Result<(), PushError> {
    let bytes = serde_json::to_vec(payload).map_err(|e| PushError::permanent(format!("dựng payload lỗi: {e}")))?;
    match sub.platform.as_str() {
        "web" => send_web(state, sub, &bytes).await,
        "fcm" => send_fcm(state, sub, payload).await,
        _ => Err(PushError::permanent("kênh push không hỗ trợ")),
    }
}

/// Xoá subscription hết hạn / token sai. Gọi sau khi đã gửi xong một lượt.
pub fn delete_subscription(c: &Connection, id: &str) -> rusqlite::Result<()> {
    c.execute("DELETE FROM push_subscriptions WHERE id = ?1", [id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_web_subscription() {
        assert!(web_parts(WebBody { endpoint: "http://push.example".into(), p256dh: Some("a".into()), auth: Some("b".into()), keys: None }).is_err());
        assert!(web_parts(WebBody { endpoint: "https://push.example".into(), p256dh: Some("a".into()), auth: Some("b".into()), keys: None }).is_ok());
    }
}
