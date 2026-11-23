//! Gửi email bằng Resend API hoặc SMTP; nếu chưa cấu hình provider thì caller tự ghi thông tin vào log.

use std::time::Duration;

use lettre::message::header::ContentType;
use lettre::message::{Mailbox, MultiPart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use reqwest::{Client, ClientBuilder};
use serde_json::json;

use super::mail_templates::Mail;

/// Cấu hình email. Resend (PIEM_RESEND_API_KEY + PIEM_RESEND_FROM) được ưu tiên;
/// nếu Resend lỗi khi gửi, SMTP (PIEM_SMTP_*) được dùng làm fallback.
#[derive(Clone, Debug)]
pub struct SmtpConfig {
    pub host: String,
    pub port: u16,
    pub user: Option<String>,
    pub pass: Option<String>,
    pub from: String,
    pub plain: bool,
    pub resend_api_key: Option<String>,
    pub resend_from: Option<String>,
}

impl SmtpConfig {
    /// Đọc cấu hình từ biến môi trường. Trả None nếu không có Resend hoặc SMTP.
    pub fn from_env() -> Option<Self> {
        let get = |k: &str| std::env::var(k).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let resend_api_key = get("PIEM_RESEND_API_KEY");
        let resend_from = get("PIEM_RESEND_FROM");
        let host = get("PIEM_SMTP_HOST");
        if resend_api_key.is_none() && host.is_none() {
            return None;
        }
        let host = host.unwrap_or_default();
        Some(Self {
            port: get("PIEM_SMTP_PORT").and_then(|p| p.parse().ok()).unwrap_or(587),
            user: get("PIEM_SMTP_USER"),
            pass: get("PIEM_SMTP_PASS"),
            from: get("PIEM_SMTP_FROM").unwrap_or_else(|| format!("PiEm <no-reply@{host}>")),
            plain: get("PIEM_SMTP_TLS").is_some_and(|v| v.eq_ignore_ascii_case("none")),
            resend_api_key,
            resend_from,
            host,
        })
    }
}

enum SmtpSender {
    Configured { transport: Box<AsyncSmtpTransport<Tokio1Executor>>, from: Mailbox },
    Unconfigured,
}

enum ResendSender {
    Configured { client: Client, api_key: String, from: String },
    Unconfigured,
}

pub struct Mailer {
    resend: ResendSender,
    smtp: SmtpSender,
}

impl Mailer {
    /// Không gửi thư (chưa cấu hình provider) — bên gọi tự in mã ra log.
    #[allow(non_upper_case_globals)]
    pub const Log: Mailer = Mailer { resend: ResendSender::Unconfigured, smtp: SmtpSender::Unconfigured };

    pub fn from_config(cfg: Option<SmtpConfig>) -> Result<Self, String> {
        let Some(cfg) = cfg else { return Ok(Self::Log) };

        let resend = match (cfg.resend_api_key, cfg.resend_from) {
            (Some(api_key), Some(from)) => {
                from.parse::<Mailbox>().map_err(|e| format!("PIEM_RESEND_FROM không hợp lệ: {e}"))?;
                // reqwest dùng rustls không kèm provider: cài ring trước khi dựng client (giống google.rs).
                let _ = rustls::crypto::ring::default_provider().install_default();
                let client = ClientBuilder::new()
                    .timeout(Duration::from_secs(20))
                    .build()
                    .map_err(|e| format!("không tạo được HTTP client cho Resend: {e}"))?;
                eprintln!("Email: Resend API (gửi từ {from})");
                ResendSender::Configured { client, api_key, from }
            }
            (Some(_), None) => return Err("có PIEM_RESEND_API_KEY nhưng thiếu PIEM_RESEND_FROM".into()),
            (None, _) => ResendSender::Unconfigured,
        };

        let smtp = if cfg.host.is_empty() {
            SmtpSender::Unconfigured
        } else {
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
            eprintln!("Email fallback: SMTP {}:{} (gửi từ {from})", cfg.host, cfg.port);
            SmtpSender::Configured { transport: Box::new(builder.build()), from }
        };

        Ok(Self { resend, smtp })
    }

    /// Có provider gửi thư thật (Resend hoặc SMTP).
    pub fn delivers(&self) -> bool {
        matches!(self.resend, ResendSender::Configured { .. }) || matches!(self.smtp, SmtpSender::Configured { .. })
    }

    /// Provider chính để báo trạng thái cho client.
    pub fn provider(&self) -> &'static str {
        match self.resend {
            ResendSender::Configured { .. } => "resend",
            ResendSender::Unconfigured => match self.smtp {
                SmtpSender::Configured { .. } => "smtp",
                SmtpSender::Unconfigured => "log",
            },
        }
    }

    /// Gửi thư theo mẫu (HTML + bản chữ thuần, xem `mail_templates`).
    pub async fn send_mail(&self, to: &str, mail: &Mail) -> Result<(), String> {
        self.deliver(to, &mail.subject, mail.text.clone(), Some(&mail.html)).await
    }

    /// Gửi thư văn bản thuần.
    #[allow(dead_code)]
    pub async fn send(&self, to: &str, subject: &str, body: String) -> Result<(), String> {
        self.deliver(to, subject, body, None).await
    }

    /// Ưu tiên Resend; khi lỗi thì thử SMTP nếu đã cấu hình.
    async fn deliver(&self, to: &str, subject: &str, body: String, html: Option<&str>) -> Result<(), String> {
        let resend_result = if let ResendSender::Configured { client, api_key, from } = &self.resend {
            Some(send_resend(client, api_key, from, to, subject, &body, html).await)
        } else {
            None
        };

        if let Some(Ok(())) = resend_result {
            return Ok(());
        }
        let resend_error = resend_result.and_then(Result::err);

        if let SmtpSender::Configured { transport, from } = &self.smtp {
            match send_smtp(transport, from, to, subject, body, html).await {
                Ok(()) => {
                    if resend_error.is_some() {
                        eprintln!("Resend gửi lỗi, đã gửi thư bằng SMTP fallback");
                    }
                    return Ok(());
                }
                Err(smtp_error) => {
                    return Err(match resend_error {
                        Some(resend_error) => format!("Resend: {resend_error}; SMTP fallback: {smtp_error}"),
                        None => smtp_error,
                    });
                }
            }
        }

        match resend_error {
            Some(error) => Err(format!("Resend: {error}")),
            None => Ok(()), // Log: caller tự log tùy ngữ cảnh.
        }
    }
}

async fn send_resend(
    client: &Client,
    api_key: &str,
    from: &str,
    to: &str,
    subject: &str,
    text: &str,
    html: Option<&str>,
) -> Result<(), String> {
    let mut payload = json!({ "from": from, "to": [to], "subject": subject, "text": text });
    if let Some(html) = html {
        payload["html"] = json!(html);
    }
    let response = client
        .post("https://api.resend.com/emails")
        .bearer_auth(api_key)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("request lỗi: {e}"))?;
    let status = response.status();
    if status.is_success() {
        Ok(())
    } else {
        let body = response.text().await.unwrap_or_default();
        let body: String = body.chars().take(500).collect();
        Err(format!("HTTP {status}: {body}"))
    }
}

async fn send_smtp(
    transport: &AsyncSmtpTransport<Tokio1Executor>,
    from: &Mailbox,
    to: &str,
    subject: &str,
    body: String,
    html: Option<&str>,
) -> Result<(), String> {
    let to: Mailbox = to.parse().map_err(|e| format!("địa chỉ nhận không hợp lệ: {e}"))?;
    let builder = Message::builder().from(from.clone()).to(to).subject(subject);
    let msg = match html {
        Some(html) => builder.multipart(MultiPart::alternative_plain_html(body, html.to_string())),
        None => builder.header(ContentType::TEXT_PLAIN).body(body),
    }
    .map_err(|e| format!("dựng thư lỗi: {e}"))?;
    transport.send(msg).await.map(|_| ()).map_err(|e| format!("SMTP: {e}"))
}
