//! Nội dung tin sự kiện (bước N3 của "Kế hoạch: thông báo", PLAN.md): mỗi hàm dựng một [`NewNotification`] hai thứ
//! tiếng; nơi xảy ra sự kiện (classes.rs, schedule.rs, billing.rs, auth.rs…) gọi `notify::emit` trong cùng transaction.
//! Giờ trong câu chữ là giờ Việt Nam (như biên nhận thanh toán).

use super::content::NewContent;
use super::mail_templates::vn_time;
use super::notify::{Action, NewNotification, Texts};

fn n(kind: &str, texts: Texts, action: Option<Action>, dedupe: Option<String>, email: bool) -> NewNotification {
    NewNotification { kind: kind.into(), texts, action, image_url: None, dedupe_key: dedupe, email }
}

fn texts(title_vi: String, body_vi: String, title_en: String, body_en: String) -> Texts {
    Texts { title_vi, body_vi, title_en: Some(title_en), body_en: Some(body_en) }
}

fn class_action(class_id: &str) -> Option<Action> {
    Some(Action::Class { id: class_id.into() })
}

// --- Lớp học ---------------------------------------------------------------------------------------------------------

/// Bài giao mới (học trò). `email`: theo cài đặt "email lớp học" của người nhận.
#[allow(clippy::too_many_arguments)]
pub fn assignment_new(class_id: &str, class: &str, teacher: &str, aid: &str, title: Option<&str>, due: Option<i64>, note: Option<&str>, email: bool) -> NewNotification {
    let (t_vi, t_en) = match title {
        Some(t) => (format!("“{t}”"), format!("“{t}”")),
        None => ("một bài mới".to_string(), "a new exercise".to_string()),
    };
    let due_vi = due.map(|d| format!(" Hạn: {}.", vn_time(d, true))).unwrap_or_default();
    let due_en = due.map(|d| format!(" Due: {} (Vietnam time).", vn_time(d, true))).unwrap_or_default();
    let note_vi = note.map(|n| format!("\nLời dặn: {n}")).unwrap_or_default();
    let note_en = note.map(|n| format!("\nNote: {n}")).unwrap_or_default();
    n(
        "class_assignment",
        texts(
            format!("Bài mới ở lớp {class}"),
            format!("{teacher} vừa giao {t_vi}.{due_vi}{note_vi}"),
            format!("New exercise in {class}"),
            format!("{teacher} assigned {t_en}.{due_en}{note_en}"),
        ),
        class_action(class_id),
        Some(format!("assign:{aid}")),
        email,
    )
}

/// Bài giao còn ≤ 24 giờ mà chưa xong (học trò).
pub fn assignment_due(class_id: &str, class: &str, aid: &str, title: Option<&str>, due: i64) -> NewNotification {
    let t = title.map(|t| format!("“{t}”")).unwrap_or_else(|| "Bài giao".into());
    let te = title.map(|t| format!("“{t}”")).unwrap_or_else(|| "An exercise".into());
    n(
        "class_due",
        texts(
            format!("Sắp tới hạn bài ở lớp {class}"),
            format!("{t} hết hạn lúc {} — bạn chưa xong bài này.", vn_time(due, true)),
            format!("Exercise due soon in {class}"),
            format!("{te} is due {} (Vietnam time) and isn't done yet.", vn_time(due, true)),
        ),
        class_action(class_id),
        Some(format!("due24:{aid}")),
        false,
    )
}

/// Giáo viên cho học trò rời lớp.
pub fn class_removed(class: &str) -> NewNotification {
    n(
        "class_removed",
        texts(
            format!("Bạn không còn ở lớp {class}"),
            format!("Giáo viên đã cho bạn rời lớp {class}. Tiến độ học của bạn vẫn giữ nguyên."),
            format!("You're no longer in {class}"),
            format!("The teacher removed you from {class}. Your learning progress is unchanged."),
        ),
        None,
        None,
        false,
    )
}

/// Giáo viên lưu trữ lớp (học trò).
pub fn class_archived(class_id: &str, class: &str) -> NewNotification {
    n(
        "class_archived",
        texts(
            format!("Lớp {class} đã kết thúc"),
            "Giáo viên đã lưu trữ lớp: không có bài giao mới nữa, bạn vẫn xem lại được bài cũ.".into(),
            format!("{class} has ended"),
            "The teacher archived the class: no new exercises, you can still look back at the old ones.".into(),
        ),
        class_action(class_id),
        None,
        false,
    )
}

/// Giáo viên xoá lớp (học trò).
pub fn class_deleted(class: &str) -> NewNotification {
    n(
        "class_deleted",
        texts(
            format!("Lớp {class} đã bị xoá"),
            format!("Giáo viên đã xoá lớp {class} cùng các bài giao. Tiến độ học của bạn vẫn giữ nguyên."),
            format!("{class} was deleted"),
            format!("The teacher deleted {class} and its exercises. Your learning progress is unchanged."),
        ),
        None,
        None,
        false,
    )
}

/// Học trò mới vào lớp (giáo viên).
pub fn class_joined(class_id: &str, class: &str, student: &str) -> NewNotification {
    n(
        "class_joined",
        texts(
            format!("{student} đã vào lớp {class}"),
            "Xem tiến độ của học trò ở trang lớp.".into(),
            format!("{student} joined {class}"),
            "See the student's progress on the class page.".into(),
        ),
        class_action(class_id),
        None,
        false,
    )
}

// --- Lịch học --------------------------------------------------------------------------------------------------------

/// Mô tả lịch: "18:00 26/11/2026 (60 phút), lặp hằng tuần tới 31/12/2026".
fn when(starts_at: i64, duration_min: i64, weekly: bool, until: Option<i64>) -> (String, String) {
    let mut vi = format!("{} ({duration_min} phút)", vn_time(starts_at, true));
    let mut en = format!("{} Vietnam time ({duration_min} min)", vn_time(starts_at, true));
    if weekly {
        match until {
            Some(u) => {
                vi.push_str(&format!(", lặp hằng tuần tới {}", vn_time(u, false)));
                en.push_str(&format!(", weekly until {}", vn_time(u, false)));
            }
            None => {
                vi.push_str(", lặp hằng tuần");
                en.push_str(", weekly");
            }
        }
    }
    (vi, en)
}

/// Lịch học mới / đổi (học trò). `changed`: sửa lịch có sẵn.
#[allow(clippy::too_many_arguments)]
pub fn session_set(class_id: &str, class: &str, title: Option<&str>, starts_at: i64, duration_min: i64, weekly: bool, until: Option<i64>, changed: bool, email: bool) -> NewNotification {
    let (w_vi, w_en) = when(starts_at, duration_min, weekly, until);
    let name = title.map(|t| format!("{t}: ")).unwrap_or_default();
    n(
        if changed { "class_session_changed" } else { "class_session_new" },
        texts(
            if changed { format!("Lịch học lớp {class} đã đổi") } else { format!("Lịch học mới ở lớp {class}") },
            format!("{name}{w_vi}."),
            if changed { format!("{class} schedule changed") } else { format!("New class time for {class}") },
            format!("{name}{w_en}."),
        ),
        class_action(class_id),
        None,
        email,
    )
}

/// Nghỉ một buổi (học trò).
pub fn session_skipped(class_id: &str, class: &str, at: i64, email: bool) -> NewNotification {
    n(
        "class_session_cancelled",
        texts(
            format!("Lớp {class} nghỉ một buổi"),
            format!("Buổi học lúc {} được nghỉ.", vn_time(at, true)),
            format!("{class}: one session cancelled"),
            format!("The session at {} (Vietnam time) is cancelled.", vn_time(at, true)),
        ),
        class_action(class_id),
        None,
        email,
    )
}

/// Bỏ cả lịch (học trò).
pub fn session_removed(class_id: &str, class: &str, starts_at: i64, weekly: bool, email: bool) -> NewNotification {
    let what_vi = if weekly { format!("lịch học hằng tuần bắt đầu {}", vn_time(starts_at, true)) } else { format!("buổi học lúc {}", vn_time(starts_at, true)) };
    let what_en = if weekly { format!("the weekly class starting {}", vn_time(starts_at, true)) } else { format!("the session at {}", vn_time(starts_at, true)) };
    n(
        "class_session_cancelled",
        texts(
            format!("Lớp {class} bỏ một lịch học"),
            format!("Giáo viên đã bỏ {what_vi}."),
            format!("{class}: class time removed"),
            format!("The teacher removed {what_en} (Vietnam time)."),
        ),
        class_action(class_id),
        None,
        email,
    )
}

/// Buổi học sắp bắt đầu (học trò + giáo viên), một lần cho mỗi buổi.
pub fn session_soon(class_id: &str, class: &str, sid: &str, at: i64, title: Option<&str>) -> NewNotification {
    let name = title.map(|t| format!(" · {t}")).unwrap_or_default();
    n(
        "class_session_soon",
        texts(
            format!("Sắp tới giờ học lớp {class}"),
            format!("Buổi học bắt đầu lúc {}{name}.", vn_time(at, true)),
            format!("{class} starts soon"),
            format!("Class starts at {} (Vietnam time){name}.", vn_time(at, true)),
        ),
        class_action(class_id),
        Some(format!("session:{sid}:{at}")),
        false,
    )
}

/// Nhắc quay lại sau khi đã bỏ tập 3 hoặc 7 ngày.
pub fn return_reminder(days: i64, last_day: i64) -> NewNotification {
    let (vi, en) = if days >= 7 {
        ("Bạn đã nghỉ tập một tuần".to_string(), "You've been away for a week".to_string())
    } else {
        ("Bạn đã nghỉ tập vài ngày".to_string(), "You've been away for a few days".to_string())
    };
    n(
        "practice_return",
        texts(vi, "Chỉ cần vài phút bên cây đàn hôm nay để lấy lại nhịp quen thuộc nhé.".into(), en, "A few minutes at the piano today is enough to get your rhythm back.".into()),
        Some(Action::Classes),
        Some(format!("return:{days}:{last_day}")),
        false,
    )
}

pub fn weekly_student_summary(minutes: i64, active_days: i64, goal_days: i64, lessons: i64, week_start: i64) -> NewNotification {
    n(
        "weekly_student",
        texts(
            "Tổng kết tuần học của bạn".into(),
            format!("Tuần vừa rồi bạn đã tập {minutes} phút trong {active_days} ngày, đạt mục tiêu {goal_days} ngày và hoàn thành {lessons} bài học. Tiếp tục giữ nhịp nhé!"),
            "Your weekly learning summary".into(),
            format!("Last week you practised for {minutes} minutes on {active_days} days, met your goal on {goal_days} days, and completed {lessons} lessons. Keep the rhythm going!"),
        ),
        Some(Action::Classes),
        Some(format!("weekly:student:{week_start}")),
        false,
    )
}

pub fn weekly_teacher_summary(classes: i64, students: i64, active_students: i64, minutes: i64, week_start: i64) -> NewNotification {
    n(
        "weekly_teacher",
        texts(
            "Tổng kết lớp học tuần này".into(),
            format!("{classes} lớp đang mở · {active_students}/{students} học trò đã tập · tổng {minutes} phút. Mở trang Lớp học để xem chi tiết."),
            "Your weekly class summary".into(),
            format!("{classes} active class{} · {active_students}/{students} students practised · {minutes} minutes total. Open Classes to see details.", if classes == 1 { "" } else { "es" }),
        ),
        Some(Action::Classes),
        Some(format!("weekly:teacher:{week_start}")),
        false,
    )
}

/// Tên ngắn để chèn vào câu (cắt bớt nếu dài); trống thì dùng tên tiếng còn lại.
fn short(primary: &str, fallback: &str) -> Option<String> {
    let t = if primary.trim().is_empty() { fallback.trim() } else { primary.trim() };
    if t.is_empty() {
        return None;
    }
    Some(if t.chars().count() > 60 { format!("{}…", t.chars().take(59).collect::<String>()) } else { t.to_string() })
}

/// Câu chữ + hành động của tin quản trị "Có nội dung học mới" (CMS phát hành bài hát / bài học mới). Đúng một bài mới →
/// bấm tin mở thẳng bài đó.
pub fn content_new(nc: &NewContent) -> (Texts, Option<Action>) {
    let (ns, nl) = (nc.songs.len(), nc.lessons.len());
    let mut vi = Vec::new();
    let mut en = Vec::new();
    if let Some(first) = nc.songs.first() {
        let t_vi = short(&first.title_vi, &first.title_en);
        let t_en = short(&first.title_en, &first.title_vi);
        match (ns, t_vi, t_en) {
            (1, Some(a), Some(b)) => {
                vi.push(format!("bài hát “{a}”"));
                en.push(format!("the song “{b}”"));
            }
            (_, Some(a), Some(b)) => {
                vi.push(format!("“{a}” và {} bài hát khác", ns - 1));
                en.push(format!("“{b}” and {} more song{}", ns - 1, if ns == 2 { "" } else { "s" }));
            }
            _ => {
                vi.push(format!("{ns} bài hát mới"));
                en.push(format!("{ns} new song{}", if ns == 1 { "" } else { "s" }));
            }
        }
    }
    if let Some(first) = nc.lessons.first() {
        match (nl, short(&first.title_vi, &first.title_en), short(&first.title_en, &first.title_vi)) {
            (1, Some(a), Some(b)) => {
                vi.push(format!("bài học “{a}”"));
                en.push(format!("the lesson “{b}”"));
            }
            _ => {
                vi.push(format!("{nl} bài học mới"));
                en.push(format!("{nl} new lesson{}", if nl == 1 { "" } else { "s" }));
            }
        }
    }
    let texts = texts(
        "Có nội dung học mới".into(),
        format!("Kho học vừa có thêm {}. Mở PiEm để thử ngay nhé!", vi.join(", ")),
        "New learning content".into(),
        format!("The library just added {}. Open PiEm to try it!", en.join(", ")),
    );
    let action = match (ns, nl) {
        (1, 0) => Some(Action::Song { id: nc.songs[0].id.clone() }),
        (0, 1) => Some(Action::Lesson { id: nc.lessons[0].id.clone() }),
        _ => None,
    };
    (texts, action.filter(|a| a.validate().is_ok()))
}

// --- Gói / thanh toán ------------------------------------------------------------------------------------------------

/// Pro / dùng thử sắp hết (`days_left` > 0) hoặc vừa hết (0). Các mốc 3 ngày, 1 ngày và hết hạn đều có email.
pub fn plan_expiry(plan: &str, days_left: i64, expires: i64) -> NewNotification {
    let trial = plan == "trial";
    let (name_vi, name_en) = if trial { ("Dùng thử Pro", "Your Pro trial") } else { ("PiEm Pro", "PiEm Pro") };
    let t = if days_left > 0 {
        texts(
            format!("{name_vi} còn {days_left} ngày"),
            format!(
                "{name_vi} hết hạn lúc {}. {}",
                vn_time(expires, true),
                if trial { "Nâng cấp để giữ bài học Pro, nhận dạng bản nhạc và lớp học." } else { "Gia hạn để không bị gián đoạn." }
            ),
            format!("{name_en} ends in {days_left} day{}", if days_left == 1 { "" } else { "s" }),
            format!("{name_en} ends {} (Vietnam time).", vn_time(expires, true)),
        )
    } else {
        texts(
            format!("{name_vi} đã hết hạn"),
            "Tài khoản đã về gói Miễn phí. Tiến độ học và bài sáng tác của bạn vẫn còn nguyên; nâng cấp lại lúc nào cũng được.".into(),
            format!("{name_en} has ended"),
            "Your account is back on the Free plan. Your progress and compositions are kept; you can upgrade any time.".into(),
        )
    };
    n(
        "plan_expiry",
        t,
        Some(Action::Upgrade { promo_code: None }),
        Some(format!("expiry:{days_left}:{expires}")),
        true,
    )
}

/// Thanh toán xong, Pro đã kích hoạt (biên nhận đi email riêng).
pub fn payment_ok(order_code: i64) -> NewNotification {
    n(
        "payment",
        texts(
            "Đã kích hoạt PiEm Pro".into(),
            format!("Thanh toán đơn #{order_code} thành công. Cảm ơn bạn đã ủng hộ PiEm!"),
            "PiEm Pro is active".into(),
            format!("Payment for order #{order_code} went through. Thank you for supporting PiEm!"),
        ),
        None,
        Some(format!("paid:{order_code}")),
        false,
    )
}

pub fn refunded(order_code: i64) -> NewNotification {
    n(
        "payment_refund",
        texts(
            format!("Đơn #{order_code} đã được hoàn tiền"),
            "Thời hạn Pro mua bằng đơn này đã được trừ lại. Tiến độ và bài của bạn vẫn còn nguyên.".into(),
            format!("Order #{order_code} refunded"),
            "The Pro time from this order has been removed. Your progress and pieces are kept.".into(),
        ),
        None,
        Some(format!("refund:{order_code}")),
        true,
    )
}

/// Quản trị viên cấp Pro.
pub fn pro_granted(days: Option<i64>) -> NewNotification {
    let (vi, en) = match days {
        Some(d) => (format!("Bạn được tặng PiEm Pro {d} ngày."), format!("You've been given {d} days of PiEm Pro.")),
        None => ("Bạn được tặng PiEm Pro không thời hạn.".to_string(), "You've been given PiEm Pro with no expiry.".to_string()),
    };
    n("plan_granted", texts("Bạn có PiEm Pro".into(), vi, "You have PiEm Pro".into(), en), None, None, false)
}

/// Bạn bè mình giới thiệu vừa mua Pro lần đầu (người giới thiệu). `days` = số ngày Pro được cộng (0: đang Pro trọn
/// đời, hoặc đã đủ `cap` lần thưởng trong 12 tháng — `capped`). Không nêu tên người được giới thiệu.
pub fn referral_reward(referee_key: &str, days: i64, capped: bool, cap: i64) -> NewNotification {
    let t = if days > 0 {
        texts(
            format!("Bạn được thêm {days} ngày PiEm Pro"),
            "Một người bạn bạn giới thiệu vừa mua PiEm Pro lần đầu. Cảm ơn bạn đã giới thiệu PiEm!".into(),
            format!("You got {days} extra days of PiEm Pro"),
            "A friend you invited just bought PiEm Pro for the first time. Thanks for recommending PiEm!".into(),
        )
    } else if capped {
        texts(
            "Bạn bè đã mua PiEm Pro nhờ bạn giới thiệu".into(),
            format!("Cảm ơn bạn! Bạn đã nhận đủ {cap} lần thưởng giới thiệu trong 12 tháng qua nên lần này không được cộng thêm ngày Pro."),
            "A friend bought PiEm Pro thanks to you".into(),
            format!("Thank you! You've already received the maximum of {cap} referral rewards in the past 12 months, so no extra Pro days this time."),
        )
    } else {
        texts(
            "Bạn bè đã mua PiEm Pro nhờ bạn giới thiệu".into(),
            "Cảm ơn bạn đã giới thiệu PiEm! Bạn đang dùng Pro trọn đời nên không cần cộng thêm ngày.".into(),
            "A friend bought PiEm Pro thanks to you".into(),
            "Thanks for recommending PiEm! You already have lifetime Pro, so no extra days are needed.".into(),
        )
    };
    n("plan_referral", t, None, Some(format!("referral:{referee_key}")), days > 0)
}

/// Người được giới thiệu mua Pro lần đầu: được cộng `days` ngày.
pub fn referral_bonus(days: i64) -> NewNotification {
    n(
        "plan_referral",
        texts(
            format!("Quà giới thiệu: thêm {days} ngày PiEm Pro"),
            format!("Bạn đăng ký qua link giới thiệu của bạn bè nên đơn mua Pro đầu tiên được tặng thêm {days} ngày."),
            format!("Referral gift: {days} extra days of PiEm Pro"),
            format!("You signed up with a friend's invite link, so your first Pro purchase comes with {days} extra days."),
        ),
        None,
        Some("referral-bonus".into()),
        false,
    )
}

// --- Bảo mật ---------------------------------------------------------------------------------------------------------

/// "Chrome trên Windows", "app PiEm trên Android"… từ User-Agent (đủ để người dùng nhận ra máy).
pub fn device_label(ua: Option<&str>) -> String {
    let ua = ua.unwrap_or_default();
    let os = if ua.contains("Android") {
        "Android"
    } else if ua.contains("iPhone") || ua.contains("iPad") {
        "iOS"
    } else if ua.contains("Windows") {
        "Windows"
    } else if ua.contains("Mac OS") || ua.contains("Macintosh") {
        "macOS"
    } else if ua.contains("Linux") {
        "Linux"
    } else {
        "thiết bị khác"
    };
    let app = if ua.contains("Tauri") || ua.contains("PiEm") {
        "app PiEm"
    } else if ua.contains("Edg/") {
        "Edge"
    } else if ua.contains("Firefox/") {
        "Firefox"
    } else if ua.contains("Chrome/") {
        "Chrome"
    } else if ua.contains("Safari/") {
        "Safari"
    } else {
        "trình duyệt"
    };
    format!("{app} trên {os}")
}

pub fn new_device(ua: Option<&str>, at: i64) -> NewNotification {
    let dev = device_label(ua);
    let dev_en = dev.replace(" trên ", " on ").replace("thiết bị khác", "another device").replace("trình duyệt", "a browser");
    n(
        "security_login",
        texts(
            "Đăng nhập trên thiết bị mới".into(),
            format!(
                "Tài khoản PiEm vừa đăng nhập bằng {dev} lúc {}.\nNếu không phải bạn: đổi mật khẩu và đăng xuất các thiết bị khác ở Cài đặt → Tài khoản.",
                vn_time(at, true)
            ),
            "New sign-in to PiEm".into(),
            format!("Your account signed in on {dev_en} at {} (Vietnam time). If this wasn't you, change your password and sign out other devices in Settings → Account.", vn_time(at, true)),
        ),
        Some(Action::Settings),
        None,
        true,
    )
}

pub fn password_changed(at: i64) -> NewNotification {
    n(
        "security_password",
        texts(
            "Mật khẩu PiEm vừa được đổi".into(),
            format!(
                "Mật khẩu tài khoản được đổi lúc {}.\nNếu không phải bạn, hãy đặt lại mật khẩu ngay bằng “Quên mật khẩu” ở màn đăng nhập.",
                vn_time(at, true)
            ),
            "Your PiEm password was changed".into(),
            format!("Your password was changed at {} (Vietnam time). If this wasn't you, reset it now with “Forgot password” on the sign-in screen.", vn_time(at, true)),
        ),
        None,
        None,
        true,
    )
}

// --- Sáng tác --------------------------------------------------------------------------------------------------------

pub fn collab_invite(owner: &str, title: &str) -> NewNotification {
    n(
        "compose_invite",
        texts(
            format!("{owner} mời bạn cùng sửa bài"),
            format!("Bài “{title}” đã có trong mục Sáng tác của bạn (trên máy tính)."),
            format!("{owner} invited you to edit"),
            format!("“{title}” is now in your Compose library (on desktop)."),
        ),
        None,
        None,
        false,
    )
}

pub fn share_removed(title: &str) -> NewNotification {
    n(
        "share_removed",
        texts(
            "Một link chia sẻ của bạn đã bị gỡ".into(),
            format!("Link chia sẻ bài “{title}” bị gỡ sau khi có báo cáo vi phạm và được quản trị viên xem xét. Bài gốc của bạn vẫn còn."),
            "One of your share links was removed".into(),
            format!("The share link for “{title}” was removed after a report was reviewed by an administrator. Your piece itself is kept."),
        ),
        None,
        None,
        true,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_labels() {
        let chrome_win = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
        assert_eq!(device_label(Some(chrome_win)), "Chrome trên Windows");
        let edge = "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0";
        assert_eq!(device_label(Some(edge)), "Edge trên Windows");
        let android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";
        assert_eq!(device_label(Some(android)), "Chrome trên Android");
        assert_eq!(device_label(None), "trình duyệt trên thiết bị khác");
    }

    #[test]
    fn content_new_texts_and_action() {
        use super::super::content::NewItem;
        let item = |id: &str, vi: &str, en: &str| NewItem { id: id.into(), title_vi: vi.into(), title_en: en.into() };
        let nc = NewContent { songs: vec![item("s1", "Bèo dạt mây trôi", "Drifting"), item("s2", "B", "B"), item("s3", "C", "C")], lessons: vec![item("l1", "Nốt Đô", "Middle C")] };
        let (t, action) = content_new(&nc);
        assert_eq!(t.body_vi, "Kho học vừa có thêm “Bèo dạt mây trôi” và 2 bài hát khác, bài học “Nốt Đô”. Mở PiEm để thử ngay nhé!");
        assert_eq!(t.body_en.as_deref(), Some("The library just added “Drifting” and 2 more songs, the lesson “Middle C”. Open PiEm to try it!"));
        assert_eq!(action, None);
        // Thiếu tên tiếng Anh → dùng tên tiếng Việt; đúng một bài học → mở bài đó.
        let (t, action) = content_new(&NewContent { songs: vec![], lessons: vec![item("solo.c1-l1", "Bàn phím", "")] });
        assert_eq!(t.body_en.as_deref(), Some("The library just added the lesson “Bàn phím”. Open PiEm to try it!"));
        assert_eq!(action, Some(Action::Lesson { id: "solo.c1-l1".into() }));
        // Không có tên → chỉ đếm.
        let (t, _) = content_new(&NewContent { songs: vec![item("x", "", ""), item("y", "", "")], lessons: vec![] });
        assert_eq!(t.body_vi, "Kho học vừa có thêm 2 bài hát mới. Mở PiEm để thử ngay nhé!");
    }

    #[test]
    fn expiry_emails_at_three_one_and_end() {
        assert!(plan_expiry("pro", 3, 0).email);
        assert!(plan_expiry("pro", 1, 0).email);
        assert!(plan_expiry("trial", 0, 0).email);
        assert_eq!(plan_expiry("trial", 1, 0).texts.title_vi, "Dùng thử Pro còn 1 ngày");
    }
}
