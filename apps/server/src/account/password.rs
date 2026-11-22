//! Mật khẩu tài khoản: băm Argon2id (tham số OWASP: 19 MiB, 2 vòng, 1 luồng), chuỗi PHC lưu ở `users.password_hash`.
//! Băm / kiểm tra tốn ~50–100 ms trên Raspberry Pi nên chạy trong `spawn_blocking`, không giữ khoá DB.

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};

use super::error::ApiError;
use super::util::random_bytes;

pub const MIN_LEN: usize = 8;
pub const MAX_LEN: usize = 128;

fn argon() -> Argon2<'static> {
    Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::new(19 * 1024, 2, 1, None).expect("tham số Argon2 hợp lệ"))
}

/// Kiểm tra độ dài (tính theo ký tự). Không ép quy tắc chữ hoa / số — độ dài quan trọng hơn (NIST 800-63B).
pub fn validate(pw: &str) -> Result<(), ApiError> {
    let n = pw.chars().count();
    if n < MIN_LEN {
        return Err(ApiError::bad_request(format!("Mật khẩu cần ít nhất {MIN_LEN} ký tự")).with("code", "weak_password".into()));
    }
    if n > MAX_LEN {
        return Err(ApiError::bad_request(format!("Mật khẩu tối đa {MAX_LEN} ký tự")).with("code", "weak_password".into()));
    }
    Ok(())
}

fn hash_sync(pw: &str) -> String {
    let salt = SaltString::encode_b64(&random_bytes::<16>()).expect("muối 16 byte hợp lệ");
    argon().hash_password(pw.as_bytes(), &salt).expect("băm Argon2").to_string()
}

fn verify_sync(pw: &str, phc: &str) -> bool {
    PasswordHash::new(phc).is_ok_and(|h| argon().verify_password(pw.as_bytes(), &h).is_ok())
}

pub async fn hash(pw: String) -> Result<String, ApiError> {
    tokio::task::spawn_blocking(move || hash_sync(&pw)).await.map_err(|e| ApiError::internal(format!("băm mật khẩu: {e}")))
}

/// `phc = None` (không có tài khoản / chưa đặt mật khẩu) vẫn tốn thời gian như một lần kiểm thật để không lộ qua thời gian
/// phản hồi; luôn trả false.
pub async fn verify(pw: String, phc: Option<String>) -> Result<bool, ApiError> {
    tokio::task::spawn_blocking(move || match phc {
        Some(h) => verify_sync(&pw, &h),
        None => {
            let _ = hash_sync(&pw);
            false
        }
    })
    .await
    .map_err(|e| ApiError::internal(format!("kiểm mật khẩu: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_and_verify() {
        let h = hash_sync("đàn piano 123");
        assert!(h.starts_with("$argon2id$"));
        assert!(verify_sync("đàn piano 123", &h));
        assert!(!verify_sync("dan piano 123", &h));
        assert!(!verify_sync("x", "không phải PHC"));
    }
}
