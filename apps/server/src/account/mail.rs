//! Gửi email (mã đăng nhập, lời mời sửa) qua SMTP bằng `lettre`; chưa cấu hình SMTP → chỉ in ra log.

use std::time::Duration;

use lettre::message::header::ContentType;
use lettre::message::Mailbox;
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

/// `PIEM_SMTP_HOST`, `PIEM_SMTP_PORT` (465 = TLS ngay; 587 / khác = STARTTLS), `PIEM_SMTP_USER`, `PIEM_SMTP_PASS`,
/// `PIEM_SMTP_FROM` (vd `PiEm <no-reply@example.com>`), `PIEM_SMTP_TLS=none` (chỉ cho máy chủ thư nội bộ / thử nghiệm).
#[derive(Clone, Debug)]
pub struct SmtpConfig {
    pub host: String,
    pub port: u16,
    pub user: Option<String>,
    pub pass: Option<String>,
    pub from: String,
    pub plain: bool,
}

impl SmtpConfig {
    pub fn from_env() -> Option<Self> {
        let get = |k: &str| std::env::var(k).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let host = get("PIEM_SMTP_HOST")?;
        Some(Self {
            port: get("PIEM_SMTP_PORT").and_then(|p| p.parse().ok()).unwrap_or(587),
            user: get("PIEM_SMTP_USER"),
            pass: get("PIEM_SMTP_PASS"),
            from: get("PIEM_SMTP_FROM").unwrap_or_else(|| format!("PiEm <no-reply@{host}>")),
            plain: get("PIEM_SMTP_TLS").is_some_and(|v| v.eq_ignore_ascii_case("none")),
            host,
        })
    }
}

pub enum Mailer {
    Smtp { transport: Box<AsyncSmtpTransport<Tokio1Executor>>, from: Mailbox },
    /// Không có SMTP: in thư ra log (chế độ dev).
    Log,
}

impl Mailer {
    pub fn from_config(cfg: Option<SmtpConfig>) -> Result<Self, String> {
        let Some(cfg) = cfg else { return Ok(Self::Log) };
        let from: Mailbox = cfg.from.parse().map_err(|e| format!("PIEM_SMTP_FROM không hợp lệ: {e}"))?;
        let builder = if cfg.plain {
            AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(cfg.host.as_str())
        } else if cfg.port == 465 {
            AsyncSmtpTransport::<Tokio1Executor>::relay(&cfg.host).map_err(|e| format!("SMTP: {e}"))?
        } else {
            AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&cfg.host).map_err(|e| format!("SMTP: {e}"))?
        };
        let mut builder = builder.port(cfg.port).timeout(Some(Duration::from_secs(20)));
        if let (Some(u), Some(p)) = (cfg.user, cfg.pass) {
            builder = builder.credentials(Credentials::new(u, p));
        }
        eprintln!("SMTP: {}:{} (gửi từ {from})", cfg.host, cfg.port);
        Ok(Self::Smtp { transport: Box::new(builder.build()), from })
    }

    pub fn is_smtp(&self) -> bool {
        matches!(self, Self::Smtp { .. })
    }

    /// Gửi thư văn bản thuần. Chế độ `Log`: không làm gì (bên gọi tự quyết định in gì ra log).
    pub async fn send(&self, to: &str, subject: &str, body: String) -> Result<(), String> {
        let Self::Smtp { transport, from } = self else { return Ok(()) };
        let to: Mailbox = to.parse().map_err(|e| format!("địa chỉ nhận không hợp lệ: {e}"))?;
        let msg = Message::builder()
            .from(from.clone())
            .to(to)
            .subject(subject)
            .header(ContentType::TEXT_PLAIN)
            .body(body)
            .map_err(|e| format!("dựng thư lỗi: {e}"))?;
        transport.send(msg).await.map(|_| ()).map_err(|e| format!("SMTP: {e}"))
    }
}
