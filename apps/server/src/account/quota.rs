//! Hạn mức nhận dạng bản nhạc (OMR) trên máy chủ theo tháng: OMR chỉ dành cho Pro / dùng thử ([`PRO_OMR_PAGES`] trang);
//! Free ([`FREE_OMR_PAGES`] = 0) bị chặn bằng 403 `code: "pro_required"` (từ 2026-11-23; trước đó Free có 3 trang). Chỉ áp
//! khi `!cfg.content_open` (xem [`super::license::enforced`]).
//!
//! - Tháng tính theo giờ Việt Nam (UTC+7, không đổi giờ): hạn mức về 0 lúc 0 h ngày 1.
//! - Số trang = số trang PDF (duyệt cây trang, không tin `/Count`), ảnh TIFF nhiều trang đếm từng trang, PNG / JPEG = 1.
//! - Quy tắc trừ lượt: trừ ngay khi job được nhận vào hàng đợi (kiểm + ghi trong một giao dịch, hai request song song
//!   không vượt được hạn mức). Hoàn lại khi job không tốn Audiveris: huỷ lúc còn chờ, server không nhận được job
//!   (Audiveris chưa sẵn sàng / hàng đợi đầy), hoặc kết quả lấy từ cache. Job đã chạy Audiveris vẫn tính — kể cả lỗi
//!   hay bị huỷ giữa chừng — vì máy chủ đã tốn CPU.
//!
//! Lượt dùng xem ở `GET /api/license`: `omrPagesUsed`, `omrPagesLimit` (null = không giới hạn, khi không áp gói),
//! `omrPagesResets` (ms, lúc hạn mức về 0).

use rusqlite::{Connection, params};
use serde_json::json;

use super::error::{ApiError, ApiResult};
use super::license::active_plan;

/// Số trang OMR mỗi tháng của gói Free: 0 — OMR chỉ cho Pro / dùng thử.
pub const FREE_OMR_PAGES: i64 = 0;
/// Số trang OMR mỗi tháng của gói Pro / dùng thử.
pub const PRO_OMR_PAGES: i64 = 200;

/// Lệch giờ Việt Nam so với UTC (ms).
pub(super) const TZ_OFFSET_MS: i64 = 7 * 3_600_000;
pub(super) const DAY_MS: i64 = 86_400_000;

/// Hạn mức OMR theo gói (`active_plan`: None = Free).
pub fn omr_limit(plan: Option<&str>) -> i64 {
    if plan.is_some() { PRO_OMR_PAGES } else { FREE_OMR_PAGES }
}

/// Một tháng tính hạn mức: `[start, end)` theo ms từ epoch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Month {
    /// `yyyymm`, vd 202611.
    pub key: i64,
    pub start: i64,
    pub end: i64,
}

/// Tháng (giờ Việt Nam) chứa thời điểm `now` (ms).
pub fn month_of(now: i64) -> Month {
    let (y, m, _) = civil_from_days((now + TZ_OFFSET_MS).div_euclid(DAY_MS));
    let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    Month {
        key: y * 100 + m,
        start: days_from_civil(y, m, 1) * DAY_MS - TZ_OFFSET_MS,
        end: days_from_civil(ny, nm, 1) * DAY_MS - TZ_OFFSET_MS,
    }
}

/// Số ngày từ 1970-01-01 → (năm, tháng, ngày) theo lịch Gregory (thuật toán của Howard Hinnant).
pub(super) fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Ngược của [`civil_from_days`].
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Lượt OMR của một tài khoản trong tháng hiện tại.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OmrQuota {
    pub used: i64,
    pub limit: i64,
    /// Lúc hạn mức về 0 (ms).
    pub resets: i64,
}

impl OmrQuota {
    pub fn remaining(&self) -> i64 {
        (self.limit - self.used).max(0)
    }
}

/// Lượt đã dùng / hạn mức tháng này của `user`.
pub fn omr_quota(c: &Connection, user: &str, now: i64) -> rusqlite::Result<OmrQuota> {
    let month = month_of(now);
    let used: i64 = c.query_row(
        "SELECT COALESCE(SUM(pages), 0) FROM omr_usage WHERE user_id = ?1 AND created >= ?2 AND created < ?3",
        params![user, month.start, month.end],
        |r| r.get(0),
    )?;
    Ok(OmrQuota { used, limit: omr_limit(active_plan(c, user, now)?), resets: month.end })
}

/// Kiểm hạn mức và ghi `pages` trang cho job `job_id` (một giao dịch). Gói Free (hạn mức 0) → 403
/// `code: "pro_required"`; vượt hạn mức → 403 `code: "omr_quota"` kèm `pages`, `used`, `limit`, `remaining`, `resets`.
pub fn reserve_omr(c: &mut Connection, user: &str, job_id: &str, pages: i64, now: i64) -> ApiResult<OmrQuota> {
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let q = omr_quota(&tx, user, now)?;
    if q.limit <= 0 {
        return Err(ApiError::forbidden(
            "Mở bản nhạc PDF / ảnh (nhận dạng OMR) thuộc gói Pro. Dùng thử miễn phí hoặc nâng cấp để mở.",
        )
        .coded("pro_required"));
    }
    if q.used + pages > q.limit {
        let remaining = q.remaining();
        let pro = q.limit >= PRO_OMR_PAGES;
        let mut msg = if remaining == 0 {
            format!("Bạn đã dùng hết {} trang nhận dạng bản nhạc của tháng này.", q.limit)
        } else {
            format!("File có {pages} trang nhưng tháng này bạn chỉ còn {remaining}/{} trang nhận dạng bản nhạc.", q.limit)
        };
        msg.push_str(if pro {
            " Hạn mức sẽ được làm mới vào đầu tháng sau."
        } else {
            " Nâng cấp Pro để nhận dạng tới 200 trang mỗi tháng."
        });
        return Err(ApiError::forbidden(msg)
            .coded("omr_quota")
            .with("pages", json!(pages))
            .with("used", json!(q.used))
            .with("limit", json!(q.limit))
            .with("remaining", json!(remaining))
            .with("resets", json!(q.resets)));
    }
    tx.execute(
        "INSERT INTO omr_usage (job_id, user_id, pages, created) VALUES (?1, ?2, ?3, ?4)",
        params![job_id, user, pages, now],
    )?;
    tx.commit()?;
    Ok(OmrQuota { used: q.used + pages, ..q })
}

/// Hoàn lượt của job (không có thì thôi).
pub fn refund_omr(c: &Connection, job_id: &str) -> rusqlite::Result<()> {
    c.execute("DELETE FROM omr_usage WHERE job_id = ?1", [job_id])?;
    Ok(())
}

// --- Đếm trang ---------------------------------------------------------------------------------------------------------

/// Số trang của file vào OMR (đã qua `omr::InputKind::sniff`). Luôn ≥ 1.
///
/// PDF: nạp bằng `lopdf` và duyệt cây trang; nếu không được thì dùng `/Count` (đọc nhanh phần metadata), cuối cùng
/// đếm thô các đối tượng `/Type /Page`. Lấy số lớn nhất để không bị khai thiếu bằng `/Count` giả.
pub fn count_pages(kind: omr::InputKind, bytes: &[u8]) -> i64 {
    let n = match kind {
        omr::InputKind::Pdf => pdf_pages(bytes),
        omr::InputKind::Tiff => tiff_pages(bytes),
        omr::InputKind::Png | omr::InputKind::Jpeg => 1,
    };
    n.max(1)
}

fn pdf_pages(bytes: &[u8]) -> i64 {
    // `lopdf` có thể panic với file hỏng → không để làm sập luồng xử lý request.
    let parsed = std::panic::catch_unwind(|| {
        let tree = lopdf::Document::load_mem(bytes).map(|d| d.get_pages().len() as i64).unwrap_or(0);
        let count = lopdf::Document::load_metadata_mem(bytes).map(|m| m.page_count as i64).unwrap_or(0);
        tree.max(count)
    })
    .unwrap_or(0);
    if parsed > 0 { parsed } else { scan_pdf_pages(bytes) }
}

/// Đếm thô `/Type /Page` (không tính `/Pages`) — dự phòng cho PDF `lopdf` không đọc được.
fn scan_pdf_pages(bytes: &[u8]) -> i64 {
    let mut n = 0;
    let mut i = 0;
    while let Some(p) = bytes[i..].windows(5).position(|w| w == b"/Type") {
        let mut j = i + p + 5;
        while j < bytes.len() && bytes[j].is_ascii_whitespace() {
            j += 1;
        }
        if bytes[j..].starts_with(b"/Page") && !bytes[j + 5..].first().is_some_and(|b| b.is_ascii_alphanumeric()) {
            n += 1;
        }
        i = j;
    }
    n
}

/// Số IFD (trang) của TIFF thường (`II*\0` / `MM\0*`).
fn tiff_pages(b: &[u8]) -> i64 {
    let le = b.starts_with(b"II");
    let u16_at = |o: usize| b.get(o..o + 2).map(|s| if le { u16::from_le_bytes([s[0], s[1]]) } else { u16::from_be_bytes([s[0], s[1]]) });
    let u32_at = |o: usize| {
        b.get(o..o + 4).map(|s| {
            let a = [s[0], s[1], s[2], s[3]];
            if le { u32::from_le_bytes(a) } else { u32::from_be_bytes(a) }
        })
    };
    let mut n = 0;
    let mut off = u32_at(4).unwrap_or(0) as usize;
    let mut last = 0;
    // IFD phải đi tới (chống vòng lặp) và nằm trong file.
    while off > last && off < b.len() && n < 10_000 {
        let Some(entries) = u16_at(off) else { break };
        n += 1;
        last = off;
        off = u32_at(off + 2 + entries as usize * 12).unwrap_or(0) as usize;
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;

    /// PDF hợp lệ tối thiểu `n` trang trắng (bảng xref đúng offset).
    fn test_pdf(n: usize) -> Vec<u8> {
        let kids: Vec<String> = (0..n).map(|i| format!("{} 0 R", i + 3)).collect();
        let mut objs = vec![
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            format!("<< /Type /Pages /Kids [{}] /Count {n} >>", kids.join(" ")),
        ];
        objs.extend((0..n).map(|_| "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>".to_string()));
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut offsets = Vec::new();
        for (i, o) in objs.iter().enumerate() {
            offsets.push(out.len());
            out.extend(format!("{} 0 obj\n{o}\nendobj\n", i + 1).bytes());
        }
        let xref = out.len();
        out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).bytes());
        for off in offsets {
            out.extend(format!("{off:010} 00000 n \n").bytes());
        }
        out.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objs.len() + 1).bytes());
        out
    }

    #[test]
    fn months_in_vietnam_time() {
        // 1970-01-01 00:00 UTC = 07:00 giờ VN.
        let m = month_of(0);
        assert_eq!(m.key, 197001);
        assert_eq!(m.start, -TZ_OFFSET_MS);
        assert_eq!(m.end, 31 * DAY_MS - TZ_OFFSET_MS);
        // 2024-02-29 (năm nhuận) → tháng 2 có 29 ngày.
        let feb = month_of(days_from_civil(2024, 2, 29) * DAY_MS);
        assert_eq!(feb.key, 202402);
        assert_eq!(feb.end - feb.start, 29 * DAY_MS);
        // 31/12 17:00 UTC = 0 h 1/1 giờ VN → đã sang năm mới.
        let ny = days_from_civil(2026, 1, 1) * DAY_MS - TZ_OFFSET_MS;
        assert_eq!(month_of(ny).key, 202601);
        assert_eq!(month_of(ny - 1).key, 202512);
        assert_eq!(month_of(ny - 1).end, ny);
        for d in [-1000, 0, 19_000, 20_513, 60_000] {
            assert_eq!(days_from_civil(civil_from_days(d).0, civil_from_days(d).1, civil_from_days(d).2), d);
        }
    }

    #[test]
    fn page_counts() {
        assert_eq!(count_pages(omr::InputKind::Png, b"\x89PNG"), 1);
        assert_eq!(count_pages(omr::InputKind::Pdf, &test_pdf(4)), 4);
        assert_eq!(count_pages(omr::InputKind::Pdf, &test_pdf(1)), 1);
        // PDF hỏng: đếm thô.
        let raw = b"%PDF-1.4\n1 0 obj <</Type /Pages>> endobj 2 0 obj <</Type/Page>> endobj 3 0 obj <</Type /Page /Parent 1 0 R>> endobj";
        assert_eq!(count_pages(omr::InputKind::Pdf, raw), 2);
        assert_eq!(count_pages(omr::InputKind::Pdf, b"%PDF-1.4 rac"), 1);
        // TIFF 2 trang (little-endian): IFD ở 8 (0 mục, tiếp theo ở 14), IFD ở 14 (0 mục, hết).
        let mut t = b"II*\0".to_vec();
        t.extend(8u32.to_le_bytes());
        t.extend(0u16.to_le_bytes());
        t.extend(14u32.to_le_bytes());
        t.extend(0u16.to_le_bytes());
        t.extend(0u32.to_le_bytes());
        assert_eq!(count_pages(omr::InputKind::Tiff, &t), 2);
        // IFD trỏ ngược → dừng.
        t[10..14].copy_from_slice(&8u32.to_le_bytes());
        assert_eq!(count_pages(omr::InputKind::Tiff, &t), 1);
    }
}
