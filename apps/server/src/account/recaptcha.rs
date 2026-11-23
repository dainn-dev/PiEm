//! Google reCAPTCHA v2 (ô "Tôi không phải người máy") cho các thao tác gửi email và đăng nhập bằng mật khẩu:
//! `POST /api/auth/email`, `/api/auth/signup`, `/api/auth/password`, `/api/auth/password/forgot`.
//!
//! Bật khi có cả `PIEM_RECAPTCHA_SITE_KEY` và `PIEM_RECAPTCHA_SECRET`; site key được trả ở `GET /api/auth/config`
//! (`recaptchaSiteKey`) để app vẽ ô xác nhận, rồi gửi token kèm thân yêu cầu (`captcha`). Chưa cấu hình → bỏ qua.
//!
//! Lỗi có `code` để app phân biệt: `captcha_required` (thiếu token — app cũ chưa biết captcha → nhắc cập nhật),
//! `captcha_failed` (token sai / hết hạn / đã dùng), `captcha_unavailable` (không gọi được Google).
//!
//! Không kiểm `hostname` của token: app máy tính / Android chạy ở `tauri.localhost` / `tauri://localhost`, nên
//! trong trang quản trị reCAPTCHA cần thêm các tên miền đó hoặc tắt "Xác minh nguồn gốc giải pháp reCAPTCHA".

use std::time::Duration;

use axum::http::StatusCode;
use serde::Deserialize;

use super::error::ApiError;
use super::util::percent_encode;
use super::AccountState;

const VERIFY_URL: &str = "https://www.google.com/recaptcha/api/siteverify";

#[derive(Deserialize)]
struct VerifyResponse {
    success: bool,
    #[serde(default, rename = "error-codes")]
    error_codes: Vec<String>,
}

/// Kiểm token captcha của một yêu cầu. Chưa cấu hình reCAPTCHA → luôn `Ok`.
pub async fn check(state: &AccountState, token: Option<&str>, ip: &str) -> Result<(), ApiError> {
    let Some(secret) = state.cfg.recaptcha_secret.as_deref() else {
        return Ok(());
    };
    let token = token.map(str::trim).filter(|t| !t.is_empty()).ok_or_else(|| {
        ApiError::bad_request("Hãy xác nhận bạn không phải người máy. Nếu không thấy ô xác nhận, hãy cập nhật PiEm lên bản mới nhất.")
            .coded("captcha_required")
    })?;
    if token.len() > 4096 {
        return Err(failed());
    }
    let unavailable = |e: String| {
        eprintln!("reCAPTCHA: không kiểm được token: {e}");
        ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Chưa kiểm tra được xác nhận người dùng, hãy thử lại sau ít phút.")
            .coded("captcha_unavailable")
    };
    let client = reqwest::Client::builder().timeout(Duration::from_secs(10)).build().map_err(|e| unavailable(e.to_string()))?;
    let res = client
        .post(VERIFY_URL)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(format!("secret={}&response={}&remoteip={}", percent_encode(secret), percent_encode(token), percent_encode(ip)))
        .send()
        .await
        .map_err(|e| unavailable(e.to_string()))?;
    if !res.status().is_success() {
        return Err(unavailable(format!("HTTP {}", res.status())));
    }
    let v: VerifyResponse = res.json().await.map_err(|e| unavailable(e.to_string()))?;
    if v.success {
        Ok(())
    } else {
        // Sai secret là lỗi cấu hình phía máy chủ, không phải lỗi của người dùng.
        if v.error_codes.iter().any(|c| c == "invalid-input-secret" || c == "missing-input-secret") {
            return Err(unavailable(format!("cấu hình secret sai: {:?}", v.error_codes)));
        }
        Err(failed())
    }
}

fn failed() -> ApiError {
    ApiError::bad_request("Xác nhận không hợp lệ hoặc đã hết hạn, hãy bấm lại ô \"Tôi không phải người máy\".").coded("captcha_failed")
}
