//! Giới hạn tần suất: token bucket trong RAM, khoá theo IP / tài khoản / email.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::extract::{ConnectInfo, Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

use super::AccountState;
use super::error::ApiError;

/// `burst` lượt dùng ngay, hồi một lượt mỗi `every`.
#[derive(Clone, Copy, Debug)]
pub struct Rate {
    pub burst: u32,
    pub every: Duration,
}

impl Rate {
    pub const fn new(burst: u32, every: Duration) -> Self {
        Self { burst, every }
    }
}

/// Các mức giới hạn (mặc định hợp với một app đồng bộ mỗi 60 s).
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// Mọi request tới API tài khoản, theo IP.
    pub ip: Rate,
    /// Mọi request đã đăng nhập, theo tài khoản.
    pub user: Rate,
    /// Xin mã đăng nhập, theo IP.
    pub email_send_ip: Rate,
    /// Xin mã đăng nhập, theo địa chỉ email.
    pub email_send_addr: Rate,
    /// Nhập mã / bấm link, theo IP.
    pub email_verify_ip: Rate,
    /// Đăng nhập Google, theo IP.
    pub google_ip: Rate,
    /// Đăng nhập bằng mật khẩu, theo IP.
    pub password_ip: Rate,
    /// Đăng nhập / đổi mật khẩu, theo địa chỉ email (chống dò mật khẩu một tài khoản từ nhiều IP).
    pub password_addr: Rate,
    /// Mở link chia sẻ công khai, theo IP.
    pub share_ip: Rate,
    /// Mời sửa chung (mỗi lượt mời mới gửi một thư bằng SMTP của người vận hành), theo tài khoản.
    pub invite_user: Rate,
    /// Mời sửa chung, theo IP.
    pub invite_ip: Rate,
    /// Mời sửa chung, theo địa chỉ được mời (một địa chỉ không bị nhiều tài khoản dội thư).
    pub invite_addr: Rate,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            ip: Rate::new(300, Duration::from_millis(200)),
            user: Rate::new(200, Duration::from_millis(300)),
            email_send_ip: Rate::new(5, Duration::from_secs(120)),
            email_send_addr: Rate::new(3, Duration::from_secs(300)),
            email_verify_ip: Rate::new(10, Duration::from_secs(30)),
            google_ip: Rate::new(10, Duration::from_secs(6)),
            password_ip: Rate::new(10, Duration::from_secs(6)),
            password_addr: Rate::new(10, Duration::from_secs(60)),
            share_ip: Rate::new(60, Duration::from_secs(1)),
            invite_user: Rate::new(10, Duration::from_secs(600)),
            invite_ip: Rate::new(20, Duration::from_secs(600)),
            invite_addr: Rate::new(3, Duration::from_secs(3600)),
        }
    }
}

struct Bucket {
    tokens: f64,
    last: Instant,
}

/// Trần số bucket giữ trong RAM. Khoá có thể do kẻ gọi sinh ra (IP sau proxy, địa chỉ email) nên phải chặn trần,
/// không chỉ dựa vào [`Limiter::sweep`] mỗi giờ.
const MAX_BUCKETS: usize = 50_000;

#[derive(Default)]
pub struct Limiter {
    buckets: Mutex<HashMap<String, Bucket>>,
}

impl Limiter {
    /// Lấy một lượt; hết lượt → `Err(số giây nên chờ)`.
    pub fn check(&self, key: &str, rate: Rate) -> Result<(), u64> {
        let now = Instant::now();
        let mut map = self.buckets.lock().unwrap_or_else(PoisonError::into_inner);
        if map.len() >= MAX_BUCKETS && !map.contains_key(key) {
            // Quá nhiều khoá (kẻ gọi đổi IP / địa chỉ liên tục): bỏ bucket lâu không dùng, vẫn đầy thì chặn khoá mới.
            map.retain(|_, b| b.last.elapsed() < Duration::from_secs(600));
            if map.len() >= MAX_BUCKETS {
                return Err(600);
            }
        }
        let b = map.entry(key.to_string()).or_insert(Bucket { tokens: rate.burst as f64, last: now });
        let every = rate.every.as_secs_f64().max(1e-6);
        b.tokens = (b.tokens + now.duration_since(b.last).as_secs_f64() / every).min(rate.burst as f64);
        b.last = now;
        if b.tokens >= 1.0 {
            b.tokens -= 1.0;
            Ok(())
        } else {
            Err(((1.0 - b.tokens) * every).ceil() as u64)
        }
    }

    pub fn check_api(&self, key: &str, rate: Rate) -> Result<(), ApiError> {
        self.check(key, rate).map_err(ApiError::too_many)
    }

    /// Bỏ các bucket lâu không dùng (đã đầy lại).
    pub fn sweep(&self) {
        let mut map = self.buckets.lock().unwrap_or_else(PoisonError::into_inner);
        map.retain(|_, b| b.last.elapsed() < Duration::from_secs(3600));
    }
}

/// IP của khách (đã qua proxy nếu `trust_proxy`), gắn vào request extension.
#[derive(Clone, Debug)]
pub struct ClientIp(pub String);

fn client_ip(state: &AccountState, req: &Request) -> String {
    if state.cfg.trust_proxy
        && let Some(ip) = req.headers().get("x-real-ip").and_then(|v| v.to_str().ok()).map(str::trim).filter(|s| !s.is_empty())
    {
        return ip.to_string();
    }
    req.extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0.ip().to_string())
        .unwrap_or_else(|| "unknown".to_string())
}

pub async fn ip_middleware(State(state): State<AccountState>, mut req: Request, next: Next) -> Response {
    let ip = client_ip(&state, &req);
    if let Err(e) = state.limiter.check_api(&format!("ip:{ip}"), state.cfg.limits.ip) {
        return e.into_response();
    }
    req.extensions_mut().insert(ClientIp(ip));
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bucket_allows_burst_then_blocks() {
        let l = Limiter::default();
        let r = Rate::new(3, Duration::from_secs(60));
        assert!(l.check("k", r).is_ok());
        assert!(l.check("k", r).is_ok());
        assert!(l.check("k", r).is_ok());
        let wait = l.check("k", r).unwrap_err();
        assert!((1..=60).contains(&wait));
        assert!(l.check("khac", r).is_ok());
    }

    #[test]
    fn bucket_count_is_capped() {
        let l = Limiter::default();
        let r = Rate::new(1, Duration::from_secs(3600));
        for i in 0..MAX_BUCKETS {
            assert!(l.check(&format!("k{i}"), r).is_ok(), "{i}");
        }
        // Khoá mới khi đã đầy → chặn; khoá đã có vẫn tính như thường (hết lượt vì burst = 1).
        assert!(l.check("khoa-moi", r).is_err());
        assert!(l.check("k0", r).is_err());
        assert_eq!(l.buckets.lock().unwrap().len(), MAX_BUCKETS);
    }

    #[test]
    fn bucket_refills() {
        let l = Limiter::default();
        let r = Rate::new(1, Duration::from_millis(20));
        assert!(l.check("k", r).is_ok());
        assert!(l.check("k", r).is_err());
        std::thread::sleep(Duration::from_millis(30));
        assert!(l.check("k", r).is_ok());
    }
}
