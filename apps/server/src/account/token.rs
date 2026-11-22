//! Ký và xác thực token bản quyền Ed25519 (L2).
//!
//! Token dạng compact: `<base64url(payload)>.<base64url(signature_64_bytes)>`.
//! Client kiểm tra chữ ký offline bằng khoá công khai Ed25519 (qua WebCrypto hoặc WASM).

use ed25519_dalek::{Signer, SigningKey, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};

use super::util::{b64url, sha256};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LicenseClaims {
    pub user_id: String,
    pub plan: String,
    pub features: Vec<String>,
    pub expires: Option<i64>,
    pub device_id: Option<String>,
    pub iat: i64,
    pub exp: i64,
}

#[derive(Clone)]
pub struct LicenseSigner {
    signing_key: SigningKey,
    verifying_key: VerifyingKey,
}

impl LicenseSigner {
    /// Khởi tạo signer. Nếu `key_seed` là None, dùng seed cố định cho môi trường dev.
    pub fn new(key_seed: Option<&str>) -> Self {
        let seed: [u8; 32] = match key_seed {
            Some(s) if !s.trim().is_empty() => {
                let h = sha256(s.as_bytes());
                h[..32].try_into().expect("32 bytes")
            }
            _ => {
                let h = sha256(b"piem-license-master-seed-dev-2026");
                h[..32].try_into().expect("32 bytes")
            }
        };
        let signing_key = SigningKey::from_bytes(&seed);
        let verifying_key = signing_key.verifying_key();
        Self { signing_key, verifying_key }
    }

    /// Khoá công khai dưới dạng base64url (32 byte).
    pub fn public_key_b64url(&self) -> String {
        b64url(self.verifying_key.as_bytes())
    }

    /// Khoá công khai thô 32 bytes.
    pub fn public_key_bytes(&self) -> [u8; 32] {
        *self.verifying_key.as_bytes()
    }

    /// Ký claims thành token `<payload>.<sig>`.
    pub fn sign(&self, claims: &LicenseClaims) -> String {
        let json_payload = serde_json::to_vec(claims).expect("claims serialize to json");
        let payload_b64 = b64url(&json_payload);
        let sig = self.signing_key.sign(payload_b64.as_bytes());
        let sig_b64 = b64url(sig.to_bytes().as_ref());
        format!("{payload_b64}.{sig_b64}")
    }

    /// Xác thực token và trả về claims.
    pub fn verify(&self, token: &str) -> Result<LicenseClaims, &'static str> {
        let (payload_b64, sig_b64) = token.split_once('.').ok_or("token thiếu dấu chấm")?;
        let sig_bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(sig_b64)
            .map_err(|_| "signature không phải base64url")?;
        if sig_bytes.len() != 64 {
            return Err("độ dài chữ ký không phải 64 byte");
        }
        let sig_arr: [u8; 64] = sig_bytes.try_into().map_err(|_| "lỗi chuyển đổi chữ ký")?;
        let sig = ed25519_dalek::Signature::from_bytes(&sig_arr);
        self.verifying_key
            .verify(payload_b64.as_bytes(), &sig)
            .map_err(|_| "chữ ký không hợp lệ")?;

        let payload_bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(payload_b64)
            .map_err(|_| "payload không phải base64url")?;
        let claims: LicenseClaims = serde_json::from_slice(&payload_bytes).map_err(|_| "json claims lỗi")?;
        Ok(claims)
    }
}

use base64::Engine;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sign_and_verify() {
        let signer = LicenseSigner::new(None);
        let claims = LicenseClaims {
            user_id: "user123".into(),
            plan: "pro".into(),
            features: vec!["learn.pro".into(), "sync".into()],
            expires: Some(1800000000000),
            device_id: Some("dev1".into()),
            iat: 1700000000000,
            exp: 1700604800000,
        };
        let token = signer.sign(&claims);
        let decoded = signer.verify(&token).expect("verify ok");
        assert_eq!(decoded, claims);

        // Giả mạo 1 ký tự
        let mut tampered = token.clone();
        tampered.replace_range(5..6, "X");
        assert!(signer.verify(&tampered).is_err());
    }
}
