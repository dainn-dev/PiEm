//! Mẫu thư của PiEm: mỗi thư có tiêu đề, bản chữ thuần (cho trình đọc thư không hiện HTML) và bản HTML.
//!
//! Giao diện theo hệ thiết kế của app (design-md/piem): dải đầu nền đen với chữ "PiEm" màu ngà + vạch dạ đỏ, thân thư
//! nền trắng dễ đọc, nút chính tối, mã 6 số chữ lớn giãn cách. Mọi style viết inline / bảng — nhiều trình đọc thư
//! (Gmail, Outlook) bỏ `<style>` và flexbox. Nội dung song ngữ: tiếng Việt trước, tiếng Anh bên dưới.

/// Một thư đã dựng xong.
pub struct Mail {
    pub subject: String,
    pub text: String,
    pub html: String,
}

const INK: &str = "#121214";
const BODY: &str = "#3d3b37";
const MUTED: &str = "#7a776f";
const IVORY: &str = "#f4efe6";
const BRAND: &str = "#e5484d";
const LINE: &str = "#ebe6dc";

/// Thoát ký tự HTML cho dữ liệu người dùng (tên, tiêu đề bài, email).
fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn p(text: &str) -> String {
    format!(r#"<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:{BODY}">{text}</p>"#)
}

fn h1(text: &str) -> String {
    format!(r#"<h1 style="margin:0 0 14px;font-size:24px;line-height:1.25;font-weight:800;color:{INK}">{text}</h1>"#)
}

fn button(href: &str, label: &str) -> String {
    format!(
        r#"<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px"><tr><td style="border-radius:999px;background:{INK}">
<a href="{href}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:700;color:{IVORY};text-decoration:none;border-radius:999px">{label}</a>
</td></tr></table>"#,
        href = esc(href)
    )
}

fn code_box(code: &str) -> String {
    format!(
        r#"<div style="margin:4px 0 18px;padding:18px 0;border-radius:14px;background:{IVORY};text-align:center;font-size:34px;font-weight:800;letter-spacing:10px;color:{INK};font-family:'SFMono-Regular',Consolas,'Courier New',monospace">{code}</div>"#
    )
}

fn small(text: &str) -> String {
    format!(r#"<p style="margin:0 0 10px;font-size:13px;line-height:1.55;color:{MUTED}">{text}</p>"#)
}

/// Bảng hai cột (nhãn · giá trị) — dùng cho biên nhận thanh toán.
fn rows(items: &[(&str, String)]) -> String {
    let mut out = format!(r#"<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 18px;border-collapse:collapse">"#);
    for (label, value) in items {
        out.push_str(&format!(
            r#"<tr><td style="padding:10px 0;border-bottom:1px solid {LINE};font-size:14px;color:{MUTED}">{label}</td><td style="padding:10px 0;border-bottom:1px solid {LINE};font-size:14px;font-weight:700;color:{INK};text-align:right">{value}</td></tr>"#,
            value = esc(value)
        ));
    }
    out.push_str("</table>");
    out
}

/// Khung thư: dải đầu PiEm, thân (tiếng Việt), phần tiếng Anh nhỏ hơn, chân thư.
fn layout(preheader: &str, vi: &str, en: &str, app_url: &str) -> String {
    format!(
        r#"<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>PiEm</title></head>
<body style="margin:0;padding:0;background:#f2efe9;font-family:'Be Vietnam Pro','Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">{preheader}</div>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f2efe9"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px">
<tr><td style="background:#0d0d0f;border-radius:20px 20px 0 0;padding:22px 28px">
  <span style="display:inline-block;font-size:22px;font-weight:800;letter-spacing:-0.3px;color:{IVORY};border-bottom:3px solid {BRAND};padding-bottom:2px">PiEm</span>
  <span style="font-size:13px;color:#8d8a84;padding-left:10px">Học piano mỗi ngày</span>
</td></tr>
<tr><td style="background:#ffffff;padding:30px 28px 10px">{vi}</td></tr>
<tr><td style="background:#ffffff;padding:6px 28px 26px;border-top:1px solid {LINE}"><div style="padding-top:18px">{en}</div></td></tr>
<tr><td style="background:#ffffff;border-radius:0 0 20px 20px;padding:0 28px 24px">
  <p style="margin:0;padding-top:16px;border-top:1px solid {LINE};font-size:12px;line-height:1.6;color:{MUTED}">PiEm · <a href="{url}" style="color:{MUTED}">{host}</a><br>Thư tự động — vui lòng không trả lời. Cần hỗ trợ: dainndev@gmail.com</p>
</td></tr>
</table></td></tr></table></body></html>"#,
        preheader = esc(preheader),
        url = esc(app_url),
        host = esc(app_url.trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('/')),
    )
}

/// Phần tiếng Anh: chữ nhỏ, màu nhạt.
fn en_block(html: &str) -> String {
    format!(r#"<div style="font-size:13px;line-height:1.6;color:{MUTED}">{html}</div>"#)
}

// ───────────────────────── các thư ─────────────────────────

/// Mã đăng nhập bằng email (kèm link đăng nhập trên trình duyệt).
pub fn login_code(code: &str, link: &str, app_url: &str) -> Mail {
    let vi = [
        h1("Mã đăng nhập PiEm"),
        p("Nhập mã sau trong app để đăng nhập:"),
        code_box(code),
        p("Hoặc bấm nút dưới đây để đăng nhập trên trình duyệt này:"),
        button(link, "Đăng nhập"),
        small("Mã và link hết hạn sau 15 phút. Nếu bạn không yêu cầu đăng nhập, hãy bỏ qua thư này."),
    ]
    .concat();
    let en = en_block(&format!("Your PiEm sign-in code is <b>{code}</b>. Or use the button above. The code and link expire in 15 minutes. If you didn't ask to sign in, ignore this email."));
    Mail {
        subject: format!("Mã đăng nhập PiEm: {code}"),
        text: format!(
            "Mã đăng nhập PiEm của bạn: {code}\n\n\
             Hoặc bấm vào link sau để đăng nhập trên trình duyệt này:\n{link}\n\n\
             Mã và link hết hạn sau 15 phút. Nếu bạn không yêu cầu đăng nhập, hãy bỏ qua thư này.\n\n---\n\
             Your PiEm sign-in code: {code}\n\
             Or open the link above. The code and link expire in 15 minutes. If you didn't ask to sign in, ignore this email.\n"
        ),
        html: layout(&format!("Mã đăng nhập: {code}"), &vi, &en, app_url),
    }
}

/// Mã xác nhận đăng ký (tài khoản có mật khẩu).
pub fn signup_code(code: &str, link: &str, app_url: &str) -> Mail {
    let vi = [
        h1("Xác nhận đăng ký PiEm"),
        p("Cảm ơn bạn đã đăng ký PiEm! Nhập mã sau trong app để hoàn tất:"),
        code_box(code),
        p("Hoặc bấm nút dưới đây để hoàn tất trên trình duyệt này:"),
        button(link, "Hoàn tất đăng ký"),
        small("Mã và link hết hạn sau 15 phút. Nếu bạn không đăng ký PiEm, hãy bỏ qua thư này."),
    ]
    .concat();
    let en = en_block(&format!("Welcome to PiEm! Your sign-up confirmation code is <b>{code}</b>, or use the button above. It expires in 15 minutes. If you didn't sign up, ignore this email."));
    Mail {
        subject: format!("Mã xác nhận đăng ký PiEm: {code}"),
        text: format!(
            "Chào mừng bạn đến với PiEm!\n\nMã xác nhận đăng ký: {code}\n\n\
             Hoặc bấm vào link sau để hoàn tất đăng ký trên trình duyệt này:\n{link}\n\n\
             Mã và link hết hạn sau 15 phút. Nếu bạn không đăng ký PiEm, hãy bỏ qua thư này.\n\n---\n\
             Welcome to PiEm! Your sign-up confirmation code: {code}\n\
             Or open the link above. The code and link expire in 15 minutes. If you didn't sign up, ignore this email.\n"
        ),
        html: layout(&format!("Mã xác nhận: {code}"), &vi, &en, app_url),
    }
}

/// Mã đặt lại mật khẩu.
pub fn reset_code(code: &str, link: &str, app_url: &str) -> Mail {
    let vi = [
        h1("Đặt lại mật khẩu"),
        p("Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu tài khoản PiEm. Mã đặt lại mật khẩu:"),
        code_box(code),
        button(link, "Đặt mật khẩu mới"),
        small("Mã và link hết hạn sau 15 phút. Nếu bạn không yêu cầu, hãy bỏ qua thư này — mật khẩu không đổi."),
    ]
    .concat();
    let en = en_block(&format!("Your PiEm password reset code is <b>{code}</b>, or use the button above to choose a new password. It expires in 15 minutes. If you didn't ask, ignore this email — your password stays the same."));
    Mail {
        subject: format!("Đặt lại mật khẩu PiEm: {code}"),
        text: format!(
            "Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu tài khoản PiEm.\n\nMã đặt lại mật khẩu: {code}\n\n\
             Hoặc mở link sau để đặt mật khẩu mới:\n{link}\n\n\
             Mã và link hết hạn sau 15 phút. Nếu bạn không yêu cầu, hãy bỏ qua thư này — mật khẩu không đổi.\n\n---\n\
             Your PiEm password reset code: {code}\n\
             Or open the link above to choose a new password. It expires in 15 minutes. If you didn't ask, ignore this email.\n"
        ),
        html: layout(&format!("Mã đặt lại mật khẩu: {code}"), &vi, &en, app_url),
    }
}

/// Chào mừng — gửi một lần khi tài khoản vừa được tạo (đăng ký, đăng nhập lần đầu bằng mã email hay Google).
pub fn welcome(name: Option<&str>, app_url: &str) -> Mail {
    let base = app_url.trim_end_matches('/');
    let hello = match name.map(str::trim).filter(|n| !n.is_empty()) {
        Some(n) => format!("Chào {},", esc(n)),
        None => "Chào bạn,".to_string(),
    };
    let item = |title: &str, body: &str| {
        format!(
            r#"<tr><td style="padding:0 0 12px;vertical-align:top;width:22px;font-size:15px;color:{BRAND}">●</td><td style="padding:0 0 12px;font-size:15px;line-height:1.55;color:{BODY}"><b style="color:{INK}">{title}</b> — {body}</td></tr>"#
        )
    };
    let vi = [
        h1("Chào mừng bạn đến với PiEm"),
        p(&hello),
        p("Tài khoản PiEm của bạn đã sẵn sàng. Bắt đầu từ đâu cũng được:"),
        format!(
            r#"<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 8px">{}{}{}</table>"#,
            item("Khoá học", "mỗi ngày khoảng 10 phút, từ phím đầu tiên tới những bản nhạc cổ điển."),
            item("Tutor", "học trọn một bài hát theo từng tầng, từ giai điệu tới đủ hai tay."),
            item("Chấm điểm khi đàn", "cắm đàn điện qua USB, hoặc để app nghe tiếng đàn qua micro."),
        ),
        button(&format!("{base}/download"), "Tải PiEm"),
        small("Đăng nhập bằng email này trong app để đồng bộ tiến độ học và bài sáng tác giữa các máy."),
    ]
    .concat();
    let en = en_block("Welcome to PiEm! Your account is ready: daily courses of about 10 minutes, the Tutor that takes you through a whole song layer by layer, and scoring with a USB MIDI keyboard or your device's microphone. Sign in with this email in the app to sync your progress across devices.");
    Mail {
        subject: "Chào mừng bạn đến với PiEm".to_string(),
        text: format!(
            "{hello_text}\n\nTài khoản PiEm của bạn đã sẵn sàng.\n\n\
             - Khoá học: mỗi ngày khoảng 10 phút, từ phím đầu tiên tới những bản nhạc cổ điển.\n\
             - Tutor: học trọn một bài hát theo từng tầng, từ giai điệu tới đủ hai tay.\n\
             - Chấm điểm khi đàn: cắm đàn điện qua USB, hoặc để app nghe tiếng đàn qua micro.\n\n\
             Tải PiEm: {base}/download\n\
             Đăng nhập bằng email này trong app để đồng bộ tiến độ học giữa các máy.\n\n---\n\
             Welcome to PiEm! Your account is ready. Download the app: {base}/download\n",
            hello_text = match name.map(str::trim).filter(|n| !n.is_empty()) {
                Some(n) => format!("Chào {n},"),
                None => "Chào bạn,".to_string(),
            }
        ),
        html: layout("Tài khoản PiEm của bạn đã sẵn sàng", &vi, &en, app_url),
    }
}

/// Thông tin một đơn đã thanh toán (cho biên nhận).
pub struct Receipt<'a> {
    pub name: Option<&'a str>,
    pub plan: &'a str,
    pub amount: i64,
    pub order_code: i64,
    pub paid_at: i64,
    /// Hạn Pro sau khi cộng gói này; `None` = trọn đời.
    pub expires: Option<i64>,
}

fn plan_label(plan: &str) -> (&'static str, &'static str) {
    match plan {
        "pro_month" => ("PiEm Pro 1 tháng", "PiEm Pro, 1 month"),
        "pro_year" => ("PiEm Pro 1 năm", "PiEm Pro, 1 year"),
        "pro_lifetime" => ("PiEm Pro trọn đời", "PiEm Pro, lifetime"),
        _ => ("PiEm Pro", "PiEm Pro"),
    }
}

/// 699000 → "699.000 đ".
fn vnd(amount: i64) -> String {
    let digits = amount.abs().to_string();
    let mut out = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(ch);
    }
    format!("{}{out} đ", if amount < 0 { "-" } else { "" })
}

/// Thời điểm (ms, UTC) → "23/11/2026 14:05" theo giờ Việt Nam (UTC+7). Không cần thư viện ngày giờ.
pub(crate) fn vn_time(ms: i64, with_time: bool) -> String {
    let secs = ms.div_euclid(1000) + 7 * 3600;
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    // Ngày dương lịch từ số ngày kể từ 1970-01-01 (thuật toán civil_from_days của Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    if with_time {
        format!("{d:02}/{m:02}/{y} {:02}:{:02}", sod / 3600, (sod % 3600) / 60)
    } else {
        format!("{d:02}/{m:02}/{y}")
    }
}

/// Biên nhận: đã nhận thanh toán, Pro đã bật.
pub fn receipt(r: &Receipt, app_url: &str) -> Mail {
    let (plan_vi, plan_en) = plan_label(r.plan);
    let until_vi = match r.expires {
        Some(e) => vn_time(e, false),
        None => "Trọn đời".to_string(),
    };
    let until_en = match r.expires {
        Some(e) => vn_time(e, false),
        None => "Lifetime".to_string(),
    };
    let hello = match r.name.map(str::trim).filter(|n| !n.is_empty()) {
        Some(n) => format!("Chào {},", esc(n)),
        None => "Chào bạn,".to_string(),
    };
    let vi = [
        h1("Đã nhận thanh toán — PiEm Pro đã bật"),
        p(&hello),
        p("Cảm ơn bạn đã ủng hộ PiEm! Gói Pro đã được kích hoạt cho tài khoản này."),
        rows(&[
            ("Gói", plan_vi.to_string()),
            ("Số tiền", vnd(r.amount)),
            ("Mã đơn hàng", r.order_code.to_string()),
            ("Thanh toán lúc", vn_time(r.paid_at, true)),
            ("Pro có hiệu lực đến", until_vi.clone()),
        ]),
        p("Mở app và đăng nhập bằng email này là dùng được toàn bộ khoá học, Tutor và thư viện bài hát."),
        button(app_url, "Mở PiEm"),
        small("Cần hoá đơn hay hoàn tiền: gửi mã đơn hàng ở trên tới dainndev@gmail.com (xem chính sách hoàn tiền trên trang web)."),
    ]
    .concat();
    let en = en_block(&format!(
        "Thank you! We received your payment for <b>{plan_en}</b> ({amount}, order {code}). Pro is active until <b>{until_en}</b> — sign in with this email in the app to use it.",
        amount = vnd(r.amount),
        code = r.order_code
    ));
    Mail {
        subject: format!("PiEm: đã nhận thanh toán đơn {}", r.order_code),
        text: format!(
            "{hello_text}\n\nCảm ơn bạn đã ủng hộ PiEm! Gói Pro đã được kích hoạt.\n\n\
             Gói: {plan_vi}\nSố tiền: {amount}\nMã đơn hàng: {code}\nThanh toán lúc: {paid}\nPro có hiệu lực đến: {until_vi}\n\n\
             Mở app và đăng nhập bằng email này để dùng Pro: {url}\n\
             Cần hoá đơn hay hoàn tiền: gửi mã đơn hàng tới dainndev@gmail.com.\n\n---\n\
             Payment received for {plan_en} ({amount}, order {code}). Pro is active until {until_en}.\n",
            hello_text = match r.name.map(str::trim).filter(|n| !n.is_empty()) {
                Some(n) => format!("Chào {n},"),
                None => "Chào bạn,".to_string(),
            },
            amount = vnd(r.amount),
            code = r.order_code,
            paid = vn_time(r.paid_at, true),
            url = app_url,
        ),
        html: layout(&format!("Đã nhận thanh toán đơn {} · Pro đã bật", r.order_code), &vi, &en, app_url),
    }
}

/// Lời mời cùng sửa một bài sáng tác.
pub fn invite(owner: &str, title: &str, to: &str, app_url: &str) -> Mail {
    let vi = [
        h1("Bạn được mời cùng sửa một bài"),
        p(&format!("<b style=\"color:{INK}\">{}</b> mời bạn cùng sửa bài “{}” trên PiEm.", esc(owner), esc(title))),
        p(&format!("Mở PiEm và đăng nhập bằng địa chỉ email này (<b>{}</b>) — bài sẽ hiện trong “Bài của tôi”.", esc(to))),
        button(app_url, "Mở PiEm"),
    ]
    .concat();
    let en = en_block(&format!("{} invited you to edit “{}” on PiEm. Open PiEm and sign in with this email address — the piece will appear in “My pieces”.", esc(owner), esc(title)));
    Mail {
        subject: format!("{owner} mời bạn cùng sửa bài “{title}” trên PiEm"),
        text: format!(
            "{owner} mời bạn cùng sửa bài “{title}” trên PiEm.\n\n\
             Mở {app_url} và đăng nhập bằng địa chỉ email này ({to}) — bài sẽ hiện trong “Bài của tôi”.\n\n---\n\
             {owner} invited you to edit “{title}” on PiEm. Open {app_url} and sign in with this email address.\n"
        ),
        html: layout(&format!("{owner} mời bạn cùng sửa bài “{title}”"), &vi, &en, app_url),
    }
}

/// Thư kèm một thông báo trong app (bài giao mới, gói sắp hết hạn, đăng nhập mới…): tiêu đề + nội dung hai thứ tiếng,
/// nút mở PiEm. Nội dung là chữ thuần (xuống dòng giữ nguyên).
pub fn notice(title_vi: &str, body_vi: &str, title_en: Option<&str>, body_en: Option<&str>, app_url: &str) -> Mail {
    let para = |s: &str| s.split('\n').filter(|l| !l.trim().is_empty()).map(|l| p(&esc(l))).collect::<String>();
    let vi = [h1(&esc(title_vi)), para(body_vi), button(app_url, "Mở PiEm")].concat();
    let en_text = match (title_en, body_en) {
        (Some(t), Some(b)) => format!("{t}. {b}"),
        (Some(t), None) => t.to_string(),
        _ => String::new(),
    };
    let en = if en_text.is_empty() { String::new() } else { en_block(&esc(&en_text)) };
    Mail {
        subject: title_vi.to_string(),
        text: format!(
            "{title_vi}\n\n{body_vi}\n\nMở PiEm: {app_url}\n{en}",
            en = if en_text.is_empty() { String::new() } else { format!("\n---\n{en_text}\n") }
        ),
        html: layout(body_vi.lines().next().unwrap_or(title_vi), &vi, &en, app_url),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notice_escapes_and_keeps_lines() {
        let m = notice("Bài mới <b>", "Dòng 1\nDòng 2", Some("New"), Some("Line"), "https://piano.example.com");
        assert_eq!(m.subject, "Bài mới <b>");
        assert!(m.html.contains("Bài mới &lt;b&gt;") && m.html.contains(">Dòng 1</p>") && m.html.contains(">Dòng 2</p>"));
        assert!(m.text.contains("New. Line"));
    }

    #[test]
    fn money_and_dates() {
        assert_eq!(vnd(699_000), "699.000 đ");
        assert_eq!(vnd(1_490_000), "1.490.000 đ");
        assert_eq!(vnd(99_000), "99.000 đ");
        // 2026-11-23 07:05 UTC = 14:05 giờ Việt Nam
        let ms = 1_795_417_500_000;
        assert_eq!(vn_time(ms, true), "23/11/2026 14:05");
        assert_eq!(vn_time(0, false), "01/01/1970");
    }

    #[test]
    fn user_data_is_escaped() {
        let m = invite("a<b>@x.vn", "<script>", "c@x.vn", "https://piano.dainn.online");
        assert!(!m.html.contains("<script>"));
        assert!(m.html.contains("&lt;script&gt;"));
    }

    /// Xuất các mẫu ra `target/mail-preview/*.html` để xem bằng trình duyệt:
    /// `cargo test -p piem-server mail_preview -- --ignored`
    #[test]
    #[ignore]
    fn mail_preview() {
        let url = "https://piano.dainn.online";
        let link = format!("{url}/api/auth/email/link?token=abc");
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/mail-preview");
        std::fs::create_dir_all(&dir).unwrap();
        let receipt_mail = receipt(
            &Receipt { name: Some("Minh"), plan: "pro_year", amount: 399_000, order_code: 1795417500, paid_at: 1_795_417_500_000, expires: Some(1_826_953_500_000) },
            url,
        );
        for (name, m) in [
            ("login", login_code("482913", &link, url)),
            ("signup", signup_code("482913", &link, url)),
            ("reset", reset_code("482913", &link, url)),
            ("welcome", welcome(Some("Minh"), url)),
            ("receipt", receipt_mail),
            ("invite", invite("owner@example.com", "Für Elise", "c@example.com", url)),
        ] {
            std::fs::write(dir.join(format!("{name}.html")), &m.html).unwrap();
            std::fs::write(dir.join(format!("{name}.txt")), format!("Subject: {}

{}", m.subject, m.text)).unwrap();
        }
    }
}
