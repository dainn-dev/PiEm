//! Xác minh ID token của Google Sign-In (JWT RS256) bằng JWKS của Google, có cache khoá.
//! Kiểm: chữ ký (khoá theo `kid`), `aud` = `PIEM_GOOGLE_CLIENT_ID`, `iss` ∈ {accounts.google.com, https://accounts.google.com},
//! `exp` (lệch tối đa 60 s), `email_verified`.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use axum::http::StatusCode;
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use serde::Deserialize;
use tokio::sync::Mutex;

use super::error::ApiError;

pub const GOOGLE_JWKS_URL: &str = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS: [&str; 2] = ["accounts.google.com", "https://accounts.google.com"];

#[derive(Deserialize)]
struct JwkSet {
    keys: Vec<Jwk>,
}

#[derive(Deserialize)]
struct Jwk {
    kid: Option<String>,
    kty: Option<String>,
    n: Option<String>,
    e: Option<String>,
}

#[derive(Deserialize)]
struct Claims {
    sub: String,
    email: Option<String>,
    #[serde(default)]
    email_verified: Option<serde_json::Value>,
    name: Option<String>,
}

/// Danh tính đã xác minh từ ID token.
#[derive(Clone, Debug)]
pub struct GoogleIdentity {
    pub sub: String,
    pub email: String,
    pub name: Option<String>,
}

enum Source {
    Remote(String),
    /// JWKS cố định (test).
    Static(String),
}

#[derive(Default)]
struct KeyCache {
    keys: HashMap<String, DecodingKey>,
    fetched: Option<Instant>,
    ttl: Duration,
}

pub struct GoogleVerifier {
    client_id: Option<String>,
    source: Source,
    cache: Mutex<KeyCache>,
}

impl GoogleVerifier {
    /// `client_id` = None → đăng nhập Google bị tắt (503).
    pub fn new(client_id: Option<String>) -> Self {
        Self { client_id, source: Source::Remote(GOOGLE_JWKS_URL.to_string()), cache: Mutex::default() }
    }

    /// Dùng JWKS cố định thay vì tải từ Google (test).
    pub fn with_static_jwks(client_id: &str, jwks_json: &str) -> Self {
        Self { client_id: Some(client_id.to_string()), source: Source::Static(jwks_json.to_string()), cache: Mutex::default() }
    }

    pub fn client_id(&self) -> Option<&str> {
        self.client_id.as_deref()
    }

    pub async fn verify(&self, id_token: &str) -> Result<GoogleIdentity, ApiError> {
        let Some(client_id) = &self.client_id else {
            return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Máy chủ chưa bật đăng nhập Google"));
        };
        let invalid = || ApiError::new(StatusCode::UNAUTHORIZED, "Token Google không hợp lệ hoặc đã hết hạn");
        let header = decode_header(id_token).map_err(|_| invalid())?;
        if header.alg != Algorithm::RS256 {
            return Err(invalid());
        }
        let kid = header.kid.ok_or_else(invalid)?;
        let key = self.key(&kid).await?.ok_or_else(invalid)?;

        let mut v = Validation::new(Algorithm::RS256);
        v.set_audience(&[client_id]);
        v.set_issuer(&ISSUERS);
        v.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
        v.leeway = 60;
        let data = decode::<Claims>(id_token, &key, &v).map_err(|_| invalid())?;
        let c = data.claims;
        let verified = match &c.email_verified {
            Some(serde_json::Value::Bool(b)) => *b,
            Some(serde_json::Value::String(s)) => s == "true",
            _ => false,
        };
        let email = c.email.as_deref().and_then(super::util::normalize_email);
        match email {
            Some(email) if verified => Ok(GoogleIdentity { sub: c.sub, email, name: c.name.filter(|n| !n.is_empty()) }),
            _ => Err(ApiError::new(StatusCode::UNAUTHORIZED, "Tài khoản Google chưa xác minh email")),
        }
    }

    /// Khoá theo `kid`: dùng cache còn hạn; thiếu `kid` thì tải lại (tối đa mỗi 30 s một lần).
    async fn key(&self, kid: &str) -> Result<Option<DecodingKey>, ApiError> {
        let mut cache = self.cache.lock().await;
        let fresh = cache.fetched.is_some_and(|t| t.elapsed() < cache.ttl);
        let recently = cache.fetched.is_some_and(|t| t.elapsed() < Duration::from_secs(30));
        if fresh && (cache.keys.contains_key(kid) || recently) {
            return Ok(cache.keys.get(kid).cloned());
        }
        let (json, ttl) = match &self.source {
            Source::Static(s) => (s.clone(), Duration::from_secs(3600)),
            Source::Remote(url) => match fetch(url).await {
                Ok(r) => r,
                // Không tải được: dùng tạm khoá cũ nếu có.
                Err(e) if cache.keys.contains_key(kid) => {
                    eprintln!("tải JWKS Google lỗi (dùng khoá cũ): {e}");
                    return Ok(cache.keys.get(kid).cloned());
                }
                Err(e) => {
                    eprintln!("tải JWKS Google lỗi: {e}");
                    return Err(ApiError::new(StatusCode::BAD_GATEWAY, "Không kiểm tra được với Google, hãy thử lại"));
                }
            },
        };
        let set: JwkSet = serde_json::from_str(&json).map_err(|e| ApiError::internal(format!("JWKS lỗi: {e}")))?;
        cache.keys = set
            .keys
            .into_iter()
            .filter(|k| k.kty.as_deref().is_none_or(|t| t == "RSA"))
            .filter_map(|k| {
                let key = DecodingKey::from_rsa_components(k.n.as_deref()?, k.e.as_deref()?).ok()?;
                Some((k.kid?, key))
            })
            .collect();
        cache.fetched = Some(Instant::now());
        cache.ttl = ttl;
        Ok(cache.keys.get(kid).cloned())
    }
}

/// Tải JWKS; thời hạn cache theo `Cache-Control: max-age` (60 s … 1 ngày, mặc định 1 giờ).
async fn fetch(url: &str) -> Result<(String, Duration), String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder().timeout(Duration::from_secs(10)).build().map_err(|e| e.to_string())?;
    let res = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status()));
    }
    let max_age = res
        .headers()
        .get(reqwest::header::CACHE_CONTROL)
        .and_then(|v| v.to_str().ok())
        .and_then(|cc| {
            cc.split(',').find_map(|p| p.trim().strip_prefix("max-age=").and_then(|n| n.trim().parse::<u64>().ok()))
        })
        .unwrap_or(3600)
        .clamp(60, 86_400);
    let body = res.text().await.map_err(|e| e.to_string())?;
    Ok((body, Duration::from_secs(max_age)))
}
