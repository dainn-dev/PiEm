//! Cache kết quả OMR theo nội dung: khoá = sha256(phiên bản Audiveris ‖ 0 ‖ byte của file vào).
//! Mỗi mục là một file `<khoá>.mxl` trong thư mục do bên gọi chọn (desktop: app cache dir/omr).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

#[derive(Debug, Clone)]
pub struct Cache {
    dir: PathBuf,
}

impl Cache {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn key(input: &[u8], engine_version: &str) -> String {
        let mut h = Sha256::new();
        h.update(engine_version.as_bytes());
        h.update([0u8]);
        h.update(input);
        h.finalize().iter().map(|b| format!("{b:02x}")).collect()
    }

    pub fn path(&self, key: &str) -> PathBuf {
        self.dir.join(format!("{key}.mxl"))
    }

    pub fn get(&self, key: &str) -> Option<Vec<u8>> {
        let bytes = fs::read(self.path(key)).ok()?;
        // Mục hỏng (ghi dở, không phải zip) thì coi như không có.
        is_zip(&bytes).then_some(bytes)
    }

    /// Ghi nguyên tử (file tạm rồi đổi tên) để hai tiến trình cùng ghi không làm hỏng mục.
    pub fn put(&self, key: &str, mxl: &[u8]) -> io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let tmp = self.dir.join(format!("{key}.{}.tmp", std::process::id()));
        fs::write(&tmp, mxl)?;
        let target = self.path(key);
        if let Err(e) = fs::rename(&tmp, &target) {
            let _ = fs::remove_file(&tmp);
            if !target.is_file() {
                return Err(e);
            }
        }
        Ok(())
    }
}

pub(crate) fn is_zip(bytes: &[u8]) -> bool {
    bytes.starts_with(b"PK\x03\x04")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_depends_on_content_and_version() {
        let a = Cache::key(b"pdf", "5.11.0");
        assert_eq!(a.len(), 64);
        assert_eq!(a, Cache::key(b"pdf", "5.11.0"));
        assert_ne!(a, Cache::key(b"pdf", "5.12.0"));
        assert_ne!(a, Cache::key(b"pdf2", "5.11.0"));
    }

    #[test]
    fn put_get_roundtrip_and_rejects_non_zip() {
        let dir = std::env::temp_dir().join(format!("piem-omr-cache-test-{}", std::process::id()));
        let cache = Cache::new(&dir);
        let key = Cache::key(b"x", "v");
        assert!(cache.get(&key).is_none());
        cache.put(&key, b"PK\x03\x04data").unwrap();
        assert_eq!(cache.get(&key).unwrap(), b"PK\x03\x04data");
        cache.put(&key, b"garbage").unwrap();
        assert!(cache.get(&key).is_none());
        let _ = fs::remove_dir_all(dir);
    }
}
