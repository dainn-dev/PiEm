//! Tiện ích: ngẫu nhiên, băm, base64url, nén, email.

use std::io::{Read, Write};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use sha2::{Digest, Sha256};

pub fn system_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    getrandom::fill(&mut buf).expect("hệ điều hành không cấp được số ngẫu nhiên");
    buf
}

pub fn b64url(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Token phiên / link đăng nhập: 256 bit ngẫu nhiên, base64url (43 ký tự).
pub fn random_token() -> String {
    b64url(&random_bytes::<32>())
}

/// Mã chia sẻ: 128 bit ngẫu nhiên, base64url (22 ký tự).
pub fn random_share_code() -> String {
    b64url(&random_bytes::<16>())
}

/// Mã 6 chữ số, phân bố đều (loại bỏ phần dư để khỏi lệch).
pub fn random_code() -> String {
    loop {
        let n = u32::from_le_bytes(random_bytes::<4>());
        if n < 4_000_000_000 {
            return format!("{:06}", n % 1_000_000);
        }
    }
}

pub fn sha256(data: &[u8]) -> Vec<u8> {
    Sha256::digest(data).to_vec()
}

pub fn gzip(data: &[u8]) -> Vec<u8> {
    let mut enc = GzEncoder::new(Vec::with_capacity(data.len() / 4 + 64), Compression::new(6));
    enc.write_all(data).expect("ghi vào Vec không lỗi");
    enc.finish().expect("ghi vào Vec không lỗi")
}

/// Giải nén, chặn ở `limit` byte (phòng dữ liệu hỏng).
pub fn gunzip(data: &[u8], limit: usize) -> std::io::Result<Vec<u8>> {
    let mut out = Vec::with_capacity(data.len() * 4);
    GzDecoder::new(data).take(limit as u64 + 1).read_to_end(&mut out)?;
    if out.len() > limit {
        return Err(std::io::Error::other("dữ liệu giải nén quá lớn"));
    }
    Ok(out)
}

/// Chuẩn hoá email (cắt khoảng trắng, chữ thường) và kiểm tra hình dạng tối thiểu.
pub fn normalize_email(s: &str) -> Option<String> {
    let e = s.trim().to_lowercase();
    if e.len() > 254 || e.chars().any(|c| c.is_whitespace() || c.is_control() || "<>()[],;:\\\"".contains(c)) {
        return None;
    }
    let (local, domain) = e.split_once('@')?;
    if local.is_empty() || local.len() > 64 || domain.contains('@') {
        return None;
    }
    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2 || labels.iter().any(|l| l.is_empty() || l.starts_with('-') || l.ends_with('-')) {
        return None;
    }
    Some(e)
}

/// Như `encodeURIComponent`.
pub fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_normalization() {
        assert_eq!(normalize_email("  An.Nguyen@Example.COM ").as_deref(), Some("an.nguyen@example.com"));
        assert!(normalize_email("khong-co-a-cong").is_none());
        assert!(normalize_email("a@b").is_none());
        assert!(normalize_email("a b@c.d").is_none());
        assert!(normalize_email("a@@c.d").is_none());
        assert!(normalize_email("a@c..d").is_none());
    }

    #[test]
    fn code_and_tokens() {
        let c = random_code();
        assert_eq!(c.len(), 6);
        assert!(c.chars().all(|ch| ch.is_ascii_digit()));
        assert_eq!(random_token().len(), 43);
        assert_eq!(random_share_code().len(), 22);
        assert_ne!(random_token(), random_token());
    }

    #[test]
    fn gzip_roundtrip_and_limit() {
        let data = br#"{"a":[1,2,3]}"#.repeat(100);
        let z = gzip(&data);
        assert!(z.len() < data.len());
        assert_eq!(gunzip(&z, data.len()).unwrap(), data);
        assert!(gunzip(&z, data.len() - 1).is_err());
    }
}
