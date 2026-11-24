# Outreach: giáo viên, trung tâm, cửa hàng đàn, creator

## Công cụ có sẵn để làm ưu đãi đối tác

Mã khuyến mãi trong hệ thống (`promo_codes`, soạn ở CMS mục Promo code) **cộng thêm N ngày Pro** (hoặc Pro trọn đời nếu để trống số ngày) khi người dùng nhập ở ô mã khuyến mãi (cửa sổ Tài khoản hoặc bảng Nâng cấp trong app, hoặc trang mua trên web). Mỗi mã có: số ngày, **số lượt dùng tối đa**, **ngày hết hạn**; mỗi tài khoản dùng một mã một lần. Nếu đang có Pro, ngày được cộng nối tiếp.

**Hệ thống hiện KHÔNG có mã giảm % giá.** Vì vậy "ưu đãi cho học trò" trong các mẫu dưới đây là **mã tặng ngày Pro** (vd. 30 ngày). Muốn giảm giá thật thì phải đổi giá chung ở CMS (áp dụng cho mọi người) hoặc làm thêm tính năng — ghi là quyết định mở.

Quy ước đặt mã (viết hoa, không dấu): `GV-<TEN>` (giáo viên), `HS-<TEN>` (học trò của giáo viên), `SHOP-<TEN>-1T` / `-3T` (cửa hàng), `CR-<TEN>` (creator).

| Đối tác | Mã cho đối tác | Mã cho người của đối tác | Link |
|---|---|---|---|
| Giáo viên | `GV-…`: Pro 365 ngày (hoặc trọn đời cho người dạy nhiều học trò), max 1 | `HS-…`: 30 ngày Pro, max = sĩ số × 1,5, hạn 60 ngày | `utm_source=teacher&utm_medium=partner&utm_campaign=teacher-<ten>` |
| Trung tâm | `GV-…` cho mỗi giáo viên | `HS-…` theo trung tâm | `utm_campaign=center-<ten>` |
| Cửa hàng đàn | — | `SHOP-…-1T` (30 ngày) / `-3T` (90 ngày), max theo số đàn dự kiến bán | `utm_source=shop&utm_medium=partner&utm_campaign=shop-<ten>` |
| Creator | `CR-…`: Pro trọn đời cho creator | `CR-…-FAN`: 30 ngày Pro, max 100–300, hạn 30 ngày | `utm_source=tiktok|youtube&utm_medium=creator&utm_campaign=cr-<ten>` |

---

## 1. Giáo viên piano dạy tư

**Tìm ở đâu:** group "Gia sư piano", "Giáo viên piano", trang cá nhân dạy đàn trên Facebook / TikTok, Google Maps "dạy piano tại nhà [quận]".

### Tin nhắn đầu (Messenger / Zalo)

> Chào thầy/cô [Tên], em là [Tên], người làm **PiEm** — app học piano tiếng Việt cho Windows, macOS và Android.
>
> Em viết vì nghĩ app có thể giúp phần **tập ở nhà** của học trò: thầy/cô mở lớp, giao bài học hoặc bài hát kèm hạn nộp, và xem mỗi em tập bao nhiêu phút, giữ chuỗi mấy ngày, đã xong bài nào. App chấm điểm qua đàn điện cắm USB hoặc **micro (dùng được với đàn cơ)**.
>
> Em xin tặng thầy/cô **1 năm PiEm Pro** để dùng thử với lớp, và một **mã 30 ngày Pro cho học trò** của thầy/cô. Không ràng buộc gì, em chỉ mong được nghe góp ý thật.
>
> Thầy/cô có muốn em gửi video 1 phút về phần lớp học không ạ?

### Email (giáo viên có website / email công khai)

**Tiêu đề:** Tặng thầy/cô 1 năm PiEm Pro — giao bài tập đàn về nhà cho học trò

> Kính gửi thầy/cô [Tên],
>
> Em là [Tên], phát triển **PiEm** (https://piano.dainn.online), ứng dụng học piano tiếng Việt.
>
> **PiEm giúp gì cho lớp của thầy/cô:**
> - **Lớp học:** mở lớp bằng mã 6 ký tự (tối đa 60 học trò), giao bài có hạn nộp, xem tóm tắt tiến độ từng em (phút tập, chuỗi ngày, bài đã xong). Dữ liệu riêng của học trò không bị lộ.
> - **Học trò tập ở nhà có người chấm:** đàn 3D với bàn tay ảo chỉ đúng ngón, chấm điểm qua đàn MIDI USB hoặc micro (đàn cơ dùng được), chế độ Chờ phím.
> - **Nội dung:** khoá Solo (8 chương, tới Für Elise), khoá Đệm hát (6 chương), 25 bài có Tutor chia từng tầng.
>
> **Đề xuất:**
> - Thầy/cô nhận mã **1 năm Pro** (mã: [GV-TEN]).
> - Học trò của thầy/cô nhận mã **30 ngày Pro** (mã: [HS-TEN]), dùng được tới [ngày].
> - Học trò không mua Pro vẫn học được 4 chương đầu khoá Solo miễn phí.
>
> Cách dùng: tải app tại https://piano.dainn.online/download?utm_source=teacher&utm_medium=partner&utm_campaign=teacher-[ten], đăng nhập, nhập mã ở cửa sổ Tài khoản trong app (ô mã khuyến mãi), rồi vào Lớp học → Tạo lớp (mở lớp là tính năng Pro — mã này mở khoá việc đó).
>
> Em rất mong nhận góp ý của thầy/cô — điều gì còn thiếu để app dùng được trong lớp thật.
>
> Trân trọng,
> [Tên] · PiEm · dainndev@gmail.com

## 2. Trung tâm âm nhạc

### Email / tin nhắn cho quản lý trung tâm

**Tiêu đề:** Đề xuất hợp tác: công cụ giao bài tập đàn về nhà cho học viên [Tên trung tâm]

> Kính gửi anh/chị [Tên], quản lý [Tên trung tâm],
>
> Em là [Tên], người làm PiEm — app học piano tiếng Việt có tính năng **lớp học** cho giáo viên.
>
> Với trung tâm, PiEm có thể dùng làm **bài tập về nhà có chấm điểm**: giáo viên giao bài, học viên tập với đàn ở nhà (đàn điện cắm USB hoặc đàn cơ qua micro), giáo viên xem tiến độ trước buổi học.
>
> **Đề xuất thí điểm 1 tháng, miễn phí:**
> 1. Mỗi giáo viên của trung tâm nhận Pro 1 năm.
> 2. Học viên của các lớp thí điểm nhận mã 30 ngày Pro.
> 3. Sau 1 tháng, em gửi trung tâm tóm tắt số giờ tập của các lớp thí điểm (chỉ số tổng hợp, không dữ liệu cá nhân) để trung tâm quyết định có dùng tiếp.
>
> Nếu phù hợp, em xin 20 phút gặp trực tiếp hoặc gọi video để demo.
>
> Trân trọng,
> [Tên] · [SĐT] · dainndev@gmail.com

*(Ghi chú: các điều khoản dài hạn như giá theo trung tâm, chia doanh thu — chưa có trong hệ thống, chỉ thảo luận sau thí điểm.)*

## 3. Cửa hàng đàn piano / organ / keyboard

**Thông điệp:** "Khách mua đàn về có ngay lộ trình học → ít bỏ đàn, ít hỏi lại cửa hàng."

**Lưu ý kỹ thuật khi tư vấn cho khách:** cắm đàn MIDI qua USB dùng **bản Windows / macOS**. Bản **Android hiện chưa nhận đàn MIDI USB** (dùng micro). Đàn cần có cổng USB MIDI / "USB to Host".

### Tin nhắn / email cho chủ cửa hàng

> Chào anh/chị [Tên], em là [Tên], người làm **PiEm** — app học piano tiếng Việt.
>
> Em muốn đề xuất một **quà tặng kèm đàn** không tốn chi phí cho cửa hàng: khách mua đàn (đặc biệt đàn điện có cổng USB) nhận một thẻ có **mã PiEm Pro 1 tháng** (hoặc 3 tháng với đàn từ [mức giá] trở lên).
>
> Khách về nhà cắm đàn vào máy tính là có: khoá học từng bước tiếng Việt, đàn 3D chỉ đúng ngón, chấm điểm từng nốt. Với đàn cơ, app chấm qua micro.
>
> **Cửa hàng nhận được:**
> - Quà tặng có giá trị (Pro 99.000đ/tháng) mà không mất tiền.
> - Thẻ in sẵn (em thiết kế) có logo cửa hàng + mã + QR tải app.
> - Em đăng giới thiệu cửa hàng trên page PiEm.
>
> Anh/chị có muốn em gửi mẫu thẻ không ạ?

### Nội dung thẻ tặng (in A6 hoặc card visit)

> **[Logo cửa hàng] × PiEm**
> Tặng bạn **[1 / 3] tháng PiEm Pro** — học piano tại nhà, có chấm điểm.
> 1. Quét QR tải app (Windows · macOS · Android)
> 2. Đăng nhập → cửa sổ Tài khoản → ô mã khuyến mãi: **[SHOP-TEN-1T]**
> 3. Cắm đàn qua USB (Windows / macOS) hoặc bật micro
> Mã dùng tới: [ngày]
> QR → `https://piano.dainn.online/download?utm_source=shop&utm_medium=partner&utm_campaign=shop-[ten]`

## 4. YouTuber / TikToker (piano, nhạc, phụ huynh, tự học)

**Chọn ai:** kênh nhỏ–vừa (5k–100k follow) dạy piano / đệm hát / review đồ âm nhạc / làm cha mẹ; tương tác thật (bình luận hỏi đáp). Xem họ từng nhận tài trợ chưa và cách họ nói về sản phẩm.

### Tin nhắn mời hợp tác

> Chào [Tên], mình là [Tên], người làm **PiEm** — app học piano tiếng Việt (đàn 3D có bàn tay ảo, chấm điểm qua đàn MIDI hoặc micro, có khoá Đệm hát).
>
> Mình xem video [tên video cụ thể] của bạn và thấy [nhận xét thật, cụ thể]. Mình nghĩ khán giả của bạn — [người mới học / phụ huynh / người thích đệm hát] — có thể thấy app hữu ích.
>
> Mình muốn mời bạn **dùng thử PiEm Pro trọn đời**, hoàn toàn không yêu cầu đăng bài. Nếu bạn thấy ổn và muốn làm video, mình có thể:
> - Tạo **mã riêng cho khán giả của bạn** (30 ngày Pro miễn phí),
> - Và [thoả thuận phí / hoa hồng nếu có — điền khi đã quyết].
>
> Điều duy nhất mình mong: bạn nói đúng những gì app làm được và chưa làm được (vd. chưa có iPhone, thư viện bài là giai điệu kinh điển, không có nhạc pop). Video có tài trợ thì ghi rõ "hợp tác cùng PiEm".
>
> Bạn có muốn mình gửi mã không?

### Brief gửi creator đã đồng ý

- **Điểm nên thử:** bàn tay ảo + nốt rơi · Chờ phím · micro với đàn cơ · khoá Đệm hát chương 1 · Tutor một bài (vd. Für Elise / Canon).
- **Phải đúng:** Windows / macOS / Android (APK từ web), chưa có iPhone; Android chưa cắm MIDI USB; miễn phí 4 chương Solo + chương 1 Đệm hát + 11 bài Cơ bản; Pro 99k/tháng, 399k/năm, 999k trọn đời; VietQR; không tự gia hạn; dùng thử 14 ngày.
- **Không nói:** "học xong trong X ngày", số người dùng, "có mọi bài hát".
- **Link + mã:** `https://piano.dainn.online/download?utm_source=[tiktok|youtube]&utm_medium=creator&utm_campaign=cr-[ten]` · mã `CR-[TEN]-FAN`.
- **Ghi nhãn tài trợ** theo quy định nền tảng.

---

## 5. Mẫu follow-up

**F1 — Sau 4–5 ngày không trả lời**
> Chào [Tên], em nhắn lại một lần về PiEm — món quà 1 năm Pro cho thầy/cô (hoặc mã cho khách của cửa hàng) vẫn còn nguyên. Nếu bây giờ chưa tiện, thầy/cô cứ bảo em, em không làm phiền nữa ạ.

**F2 — Đã đồng ý, sau 7 ngày dùng**
> Chào [Tên], đã một tuần từ khi [thầy/cô / cửa hàng] dùng PiEm. Có chỗ nào khó dùng, hoặc học trò / khách hỏi gì mà app chưa làm được không ạ? Em đang ưu tiên sửa theo góp ý của giáo viên.

**F3 — Sau 30 ngày (giáo viên / trung tâm)**
> Chào [Tên], một tháng rồi ạ. Mã 30 ngày Pro của học trò sắp hết hạn [ngày]. Nếu lớp thấy hữu ích, em có thể [tạo thêm mã cho lớp mới / gia hạn mã]. Thầy/cô có muốn tiếp tục không?

**F4 — Cảm ơn và xin phép giới thiệu**
> Cảm ơn [Tên] đã dùng PiEm với [lớp / cửa hàng]. Em xin phép nhắc tên [thầy/cô / cửa hàng] trên page PiEm như một đối tác được không ạ? (Chỉ khi đồng ý.)

**F5 — Creator sau khi đăng video**
> Cảm ơn bạn vì video! Mã `CR-[TEN]-FAN` đã có [số lượt đổi thật] lượt đổi. Bạn muốn mình tăng số lượt / gia hạn mã không?

Quy tắc: **tối đa 2 lần nhắn** khi chưa có phản hồi. Ai từ chối → đánh dấu "không liên hệ lại 6 tháng".

---

## 6. Bảng theo dõi đối tác

Chép sang Google Sheet. Cập nhật mỗi thứ 4.

| # | Tên | Loại (GV / TT / Shop / Creator) | Kênh liên hệ | Khu vực | Ngày nhắn | Trạng thái | Mã đối tác | Mã cho học trò / khách | Max / Đã đổi | utm_campaign | Follow-up kế tiếp | Ghi chú |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Cô Lan | GV | Zalo | Q.3, HCM | 2026-11-25 | Đã nhắn | GV-LAN | HS-LAN | 30 / 0 | teacher-co-lan | 2026-11-30 | Dạy 15 em, đàn cơ |
| 2 | | | | | | | | | | | | |

**Trạng thái:** `Chưa nhắn` → `Đã nhắn` → `Đã trả lời` → `Đang thử` → `Đối tác` / `Từ chối` / `Im lặng`.

**Chỉ số theo dõi mỗi tháng:** số đối tác mới · số lượt đổi mã theo đối tác (bảng `promo_redemptions`) · số lớp mở / số học trò · số đơn mua có `utm_campaign` của đối tác.
