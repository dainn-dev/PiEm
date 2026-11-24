# Lịch chiến dịch theo mùa — 12/2026 đến 9/2027

## Công cụ đang có (dùng gì cho chiến dịch)

| Công cụ | Ở đâu | Làm được | Không làm được |
|---|---|---|---|
| **Bảng giá** | CMS → "Bảng giá" (`price_month`, `price_year`, `price_lifetime`), bấm Xuất bản. Server: `billing.rs` (`Prices`, `GET /api/billing/plans`) | Đổi giá bán **cho mọi người**; app và web tự hiển thị giá mới, gói năm tự tính "Tiết kiệm N%". Đơn đã tạo giữ giá cũ | — |
| **Flash sale** | CMS → "Bảng giá", mục Sale: `sale_percent` (1–90 %, mọi gói) và / hoặc giá sale riêng `sale_price_month` / `_year` / `_lifetime`, `sale_starts_at`, `sale_ends_at`, `sale_label` (vd "Black Friday") | **Tự bật / tự tắt theo giờ** (không cần đổi tay lúc 00:00), không cần mã. Web / app hiện **giá gạch ngang**, nhãn sale và ngày kết thúc (đếm ngược khi còn < 48 giờ); đơn tính giá sale | Không cộng dồn với mã giảm giá (giá tốt hơn cho khách được áp) |
| **Chiến dịch popup** | CMS → Campaign; server `apps/server/src/account/campaign.rs` (`GET /api/campaigns/active`) | Popup trong app: tiêu đề, nhãn (badge), nội dung, ảnh, nút (`upgrade` mở bảng nâng cấp / `link` mở URL / `info`), **hiện mã khuyến mãi kèm nút sao chép**, nhắm `all`, `free_only` (ẩn với người đang Pro), `trial` (đang dùng thử) hoặc `lapsed` (từng Pro / dùng thử nay hết — win-back), `priority`, `start_at` / `end_at` tự bật tắt. Người dùng ẩn được tới hôm sau | Chỉ hiện 1 chiến dịch (priority cao nhất) mỗi lúc |
| **Mã khuyến mãi** | CMS → Promo code; DB `promo_codes` (`kind`, `value`, `days`, `plans`, `first_purchase_only`, `max_uses`, `starts_at`, `expires_at`) | 4 loại: `days` — **tặng N ngày Pro** qua nút Kích hoạt (để trống `days` = trọn đời); `percent` — **giảm % khi mua** (1–90 %); `amount` — **giảm số tiền khi mua** (giá sau giảm ≥ 1.000đ); `bonus` — **mua gói tháng / năm tặng thêm N ngày** (vd "mua gói năm tặng 90 ngày"). Điều kiện: gói áp dụng, chỉ lần mua đầu, ngày bắt đầu / hết hạn, số lượt; mỗi tài khoản 1 lần / mã. Mã mua hàng chỉ tính lượt khi đơn đã thanh toán; mã trong popup `upgrade` được điền sẵn vào bước thanh toán | Mã giảm giá không cộng dồn với flash sale (giá nào thấp hơn thì áp); `bonus` không áp cho gói trọn đời |
| **Dùng thử 14 ngày** | Có sẵn, 1 lần / tài khoản, không cần thẻ | Lời kêu gọi "thử Pro miễn phí" mọi mùa | — |
| **Giới thiệu bạn bè** (đang làm) | `?ref=MÃ` | Cả hai +30 ngày Pro khi bạn bè mua lần đầu | Chỉ dùng khi đã chạy thật |

**Quy tắc chung:**
- Mỗi chiến dịch: 1 ưu đãi chính, 1 hạn chót rõ ràng, 1 `utm_campaign`.
- Popup chiến dịch: `target_plan = free_only` cho ưu đãi mua; `all` cho tin tức / mã tặng.
- Giảm giá có thời hạn: dùng **flash sale** (có `sale_ends_at`, tự hết) thay vì sửa `price_*`. Nếu vẫn sửa giá thường thì **đặt nhắc lịch** để trả giá về mặc định (99.000 / 399.000 / 999.000) đúng giờ kết thúc.
- Mã giảm giá dành cho nhóm riêng (đối tác, khách cũ, lần mua đầu); ưu đãi cho mọi người dùng flash sale. Hai thứ không cộng dồn.
- Khuyến mại giảm giá phải tuân thủ quy định về khuyến mại (vd. mức giảm tối đa, thông báo khuyến mại) — kiểm tra quy định hiện hành trước khi chạy mức giảm sâu.
- Hoàn tiền 7 ngày lần mua đầu vẫn áp dụng trong khuyến mãi — nói rõ để người mua yên tâm.
- Không nói "giá gốc X" nếu chưa từng bán ổn định ở giá X.

---

## 0. NGAY BÂY GIỜ — Black Friday / Cyber Monday 2026

Hôm nay là **thứ 3, 24/11/2026**. Black Friday **thứ 6, 27/11**; Cyber Monday **thứ 2, 30/11**.

**Ưu đãi đề xuất (chọn 1, giữ đơn giản):**
- **Phương án A (khuyên dùng): Trọn đời 999.000đ → 699.000đ** từ 27/11 00:00 đến 30/11 23:59. Lý do: gói trọn đời ít ảnh hưởng doanh thu định kỳ, dễ nói, hợp tâm lý "mua một lần".
- Phương án B: Gói năm 399.000đ → 299.000đ (≈25.000đ/tháng).
- Không giảm gói tháng.

| Khi nào | Việc | Công cụ |
|---|---|---|
| **Thứ 3–4 (24–25/11)** | Chốt mức giá. **Đặt flash sale** trong CMS Bảng giá: `sale_price_lifetime = 699000` (phương án A) hoặc `sale_price_year = 299000` (B), `sale_label = Black Friday`, `sale_starts_at = 27/11 00:00`, `sale_ends_at = 1/12 00:00` → Xuất bản ngay (tự bật / tự tắt đúng giờ; web và app hiện giá gạch ngang + ngày kết thúc). Tạo popup Campaign: tiêu đề "Black Friday: Trọn đời 699.000đ", badge "Chỉ 27–30/11", nội dung 2 câu, `action_type = upgrade`, `target_plan = free_only`, `start_at = 27/11 00:00`, `end_at = 30/11 23:59`, priority cao | CMS Campaign |
| Thứ 4–5 | Quay 3 video: V04 (bảng điểm), V02 (đàn cơ), V07 (Tutor Für Elise) + bản cắt 15s có chữ "Trọn đời 699k – tới 30/11". Viết 1 bài page (dạng P09 + dòng ưu đãi) | `video-scripts.md`, `facebook-posts.md` |
| Thứ 5 (26/11) tối | Đăng teaser: "Mai có ưu đãi lớn nhất năm cho gói Trọn đời" | TikTok / Page |
| **Thứ 6 (27/11) 00:00** | Sale tự bật. Kiểm tra trang /pricing và bảng nâng cấp trong app (giá gạch ngang, nhãn Black Friday). (Nếu không dùng flash sale: đổi tay `price_lifetime` = 699000 → Xuất bản) | CMS Bảng giá |
| Thứ 6 sáng | Đăng video + bài page + Zalo Z4 cho người từng hỏi giá. Link `utm_campaign=bf2026` | |
| Thứ 7–CN | 1 video / ngày, trả lời inbox | |
| **Thứ 2 (30/11)** | Cyber Monday: "Ngày cuối" — video đếm ngược, đăng lại bài | |
| **Thứ 3 (1/12) 00:00** | Sale tự tắt — kiểm tra lại giá thường; sau đó xoá các trường sale trong CMS cho gọn. (Nếu đã đổi tay: trả `price_lifetime` = 999000 → Xuất bản) | CMS Bảng giá |
| Thứ 4 (2/12) | Đếm đơn theo gói và `utm_campaign=bf2026`, ghi lại để so với Tết | CMS đơn hàng |

**Link mẫu:** `https://piano.dainn.online/pricing?utm_source=tiktok&utm_medium=video&utm_campaign=bf2026`

**Câu chữ popup:**
> **Black Friday: PiEm Pro Trọn đời 699.000đ**
> Trả một lần, mở toàn bộ khoá học, 25 bài hát với Tutor và sáng tác — dùng mãi mãi. Thanh toán VietQR, hoàn 100% trong 7 ngày nếu không ưng. Ưu đãi tới hết 30/11.

---

## Lịch tổng (12/2026 – 9/2027)

| Thời gian | Dịp | Ưu đãi gợi ý | Góc nội dung | Công cụ | `utm_campaign` |
|---|---|---|---|---|---|
| 1–25/12/2026 | **Noel** | Không giảm giá (vừa xong BF). Đẩy **dùng thử 14 ngày** — bắt đầu trước 11/12 là kịp tập Noel. Popup `info`/`upgrade`: "Học Jingle Bells kịp Noel" | "Kịp đàn tặng cả nhà đêm Noel": Jingle Bells, We Wish You a Merry Christmas, Đêm thánh vô cùng (đều Pro); We Wish You và Đêm thánh vô cùng còn nằm trong bài "Bài hát mùa lễ hội" (chương 7 Solo) và "Đệm bài Giáng sinh" (chương 5 Đệm hát). Video V30 | Campaign (`all`), trial | `noel2026` |
| 26/12/2026 – 10/1/2027 | **Năm mới — "mục tiêu 2027"** | Thử thách 30 ngày cộng đồng (P14), thưởng **mã 30 ngày Pro** cho ai giữ chuỗi 30 ngày | "Năm nay học đàn thật": series V11–V16 bắt đầu 1/1 | Promo code (`days=30`, `max_uses` theo số người đạt, hạn 15/2) | `30ngay-2027` |
| 11–27/1/2027 | **Trước Tết** | **Gói năm 399.000đ → 329.000đ** (hoặc trọn đời 799.000đ) từ 18/1 đến 27/1 | "Lì xì cho con một năm học đàn"; "Tết này đàn cho ông bà nghe" (bài dễ, miễn phí: Ngôi sao lấp lánh, Khúc hoan ca, Kìa con bướm vàng) | CMS Bảng giá + Campaign `free_only` | `tet2027` |
| 28/1 – 14/2/2027 | **Tết Nguyên Đán (Mùng 1 = 6/2)** | Giảm hoạt động (đội nghỉ, máy chủ ổn định). Không chạy ưu đãi mới; trả giá về mặc định trước 28/1. Đăng video chúc Tết đàn bài vui | "Đàn gì ngày Tết khi khách đến chơi": bài vui, ngắn, hai tay | Campaign `info` chúc Tết (không mã) | `tet2027` |
| 15/2 – 28/2 | Sau Tết — "đi học lại" | Đẩy **lớp học** cho giáo viên (học trò quay lại lớp); mã `HS-…` cho lớp mới | Video V10 (giáo viên giao bài), outreach đợt 2 | Promo codes đối tác | `teacher-…` |
| 1–8/3/2027 | **Quốc tế Phụ nữ 8/3** | **Tặng một tháng học đàn**: người mua Pro (bất kỳ gói) trong 1–8/3 nhắn page → nhận **mã 30 ngày Pro** để tặng mẹ / vợ / bạn gái (làm tay: tạo mã `days=30, max_uses=1`) | "Tặng người phụ nữ của bạn bài hát đầu tiên"; người phụ nữ tự học piano tuổi 30+ (V21) | Promo codes đơn lẻ, Campaign `all` | `8-3-2027` |
| 4–5/2027 | Giữa kỳ, chuẩn bị hè | Không giảm. Đẩy **giới thiệu bạn bè** (nếu đã chạy) | Series phá huyền thoại, mẹo (V20–V27) | Referral | `referral` |
| 20/5 – 1/6/2027 | **Quốc tế Thiếu nhi 1/6** | **Trọn đời 999.000đ → 799.000đ** hoặc gói năm 329.000đ, 25/5–1/6. Nhắm phụ huynh | "Quà 1/6 dùng được cả năm"; video bé chơi Chúc mừng sinh nhật (Pro), Kìa con bướm vàng (miễn phí) | CMS Bảng giá, Campaign `free_only` | `1-6-2027` |
| 6–8/2027 | **Hè** | "Hè 60 ngày học đàn": dùng thử 14 ngày + thử thách chuỗi, thưởng mã 30 ngày Pro. Trung tâm / giáo viên mở lớp hè: mã `HS-…` | "Con nghỉ hè không chỉ xem điện thoại"; kế hoạch tuần cho phụ huynh (P05) | Promo code, Campaign `all` | `he2027` |
| 15/8 – 10/9/2027 | **Khai giảng (5/9)** | **Gói năm 399.000đ → 329.000đ** 25/8–10/9. Outreach giáo viên / trung tâm đợt 3 trước năm học | "Năm học mới, lịch tập 10 phút/ngày"; người lớn "học lại từ đầu tháng 9"; cửa hàng đàn mùa mua đàn đầu năm học (thẻ tặng `SHOP-…`) | CMS Bảng giá, Campaign, promo đối tác | `khaigiang2027` |

## Mẫu điền popup Campaign

| Trường | Ví dụ (Tết) |
|---|---|
| `title` | Lì xì năm mới: PiEm Pro 1 năm 329.000đ |
| `badge` | Tới hết 27/1 |
| `content` | Một năm học piano trọn vẹn: cả 2 khoá, 25 bài hát với Tutor, sáng tác. Thanh toán VietQR, không tự gia hạn. |
| `image_url` | Banner 16:9 nền đỏ / vàng, đàn 3D |
| `action_type` / `action_label` | `upgrade` / "Xem ưu đãi" |
| `promo_code` | (trống — ưu đãi nằm ở giá / flash sale; hoặc một mã `percent` / `amount` / `bonus` → điền sẵn vào bước thanh toán) |
| `target_plan` | `free_only` |
| `priority` | 10 |
| `start_at` / `end_at` | 18/1/2027 00:00 / 27/1/2027 23:59 |

Mẫu **win-back** (người từng Pro / dùng thử nay hết): Promo code `QUAYLAI` (`kind = percent`, `value = 20`, `plans = pro_year`, `expires_at` 2 tuần) + Campaign `action_type = upgrade`, `promo_code = QUAYLAI`, `target_plan = lapsed`. Nhắc người đang dùng thử: Campaign `target_plan = trial` ("Còn vài ngày dùng thử — giữ tiến độ với gói năm").

Mẫu khi **tặng mã** (vd. thử thách năm mới): `action_type = info`, `promo_code = CHUOI30`, nội dung hướng dẫn nhập mã ở cửa sổ Tài khoản; `target_plan = all`.

## Sau mỗi chiến dịch (15 phút)

- Số đơn theo gói trong khoảng ngày chiến dịch, so với 2 tuần trước.
- Đơn có `utm_campaign` của chiến dịch / tổng đơn.
- Số lượt đổi mã (`promo_redemptions`).
- Ghi 1 dòng "giữ / bỏ / đổi" cho mùa sau.
