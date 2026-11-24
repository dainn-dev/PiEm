# Google Play — bản nháp trang ứng dụng

> Trạng thái: **PiEm chưa lên Google Play** (PLAN.md: "Chưa lên Google Play / App Store; tiếp tục phát hành qua GitHub (L6 để sau)"). Bản nháp này để sẵn khi quyết định lên. Đọc mục **Quyết định còn mở** trước khi nộp.

## Quyết định còn mở (chủ sản phẩm quyết)

| # | Vấn đề | Vì sao quan trọng | Phương án |
|---|---|---|---|
| 1 | **Thanh toán Pro** | PLAN.md: "Chính sách Play bắt buộc dùng Play Billing cho hàng số" khi phát hành trên Google Play. Bán Pro qua VietQR / PayOS ngay trong bản Play, hoặc dẫn người dùng ra web để mua, có thể bị từ chối. | **A.** Tích hợp Play Billing (L6 trong PLAN: xác minh biên lai phía server, chung bảng entitlements) — Google thu phí dịch vụ, giá Play có thể phải khác giá VietQR. **B.** Bản Play chỉ có nội dung miễn phí + đăng nhập (Pro mua nơi khác vẫn dùng được), **không** có nút mua / link mua / nhắc giá trong app — cần đọc kỹ chính sách hiện hành xem cách này có được chấp nhận cho app của mình không. **C.** Kiểm tra Việt Nam có thuộc chương trình thanh toán thay thế (alternative / user choice billing) của Google không và điều kiện đi kèm. → Kiểm tra chính sách Payments mới nhất trên Play Console Help trước khi chọn. |
| 2 | **Tự cập nhật APK** | Bản APK hiện tự tải APK mới từ GitHub và xin quyền `REQUEST_INSTALL_PACKAGES`. App trên Play không được tự cập nhật ngoài Play và quyền này bị hạn chế. | Làm biến thể build cho Play: tắt updater và bỏ quyền `REQUEST_INSTALL_PACKAGES` (giống bản Microsoft Store đã tắt tự cập nhật). |
| 3 | **Tên gói** | Mã định danh hiện là `dev.piem.desktop`. Tên gói trên Play là vĩnh viễn. Giữ nguyên thì người đã cài APK có thể cập nhật lên bản Play **chỉ khi** cùng khoá ký. | Giữ `dev.piem.desktop` + dùng Play App Signing với khoá tải lên phù hợp, hoặc tên gói mới (người dùng APK phải cài lại). |
| 4 | **Đối tượng mục tiêu** | Nếu chọn nhóm tuổi có trẻ dưới 13, app phải theo chính sách Gia đình (Families) — ràng buộc thêm về quảng cáo, SDK, dữ liệu. Chính sách quyền riêng tư hiện cho trẻ dùng không cần tài khoản; dưới 16 tuổi tạo tài khoản cần cha mẹ đồng ý. | Bắt đầu với **13+** (người lớn, phụ huynh dùng cùng con) cho đơn giản; xét Families sau. Marketing cho phụ huynh vẫn nhắm **phụ huynh** là người tải. |
| 5 | **Xoá tài khoản qua web** | Play yêu cầu có đường dẫn web để yêu cầu xoá tài khoản. | **Đã có** (25/11/2026): https://piano.dainn.online/account → đăng nhập → "Xoá tài khoản" (gõ lại email để xác nhận); không đăng nhập được thì gửi email dainndev@gmail.com. Điền link này vào Data safety → Account deletion. |
| 6 | **Thông báo trên Android 13+** | App dùng plugin thông báo (nhắc giữ chuỗi); manifest chưa thấy `POST_NOTIFICATIONS`. | Kiểm tra trước khi nộp. |

---

## Thông tin trang

**Tên ứng dụng** (≤ 30 ký tự)

```
PiEm: Học Piano 3D
```
(18 ký tự. Phương án khác: `PiEm – Học đàn piano mỗi ngày` — 29 ký tự.)

**Mô tả ngắn** (≤ 80 ký tự)

```
Học piano tại nhà: đàn 3D, bàn tay ảo, chấm điểm qua micro ngay khi bạn đàn.
```
(76 ký tự.)

**Mô tả đầy đủ** (≤ 4000 ký tự)

```
PiEm giúp bạn học piano tại nhà như chơi game: đàn 3D chỉ rõ từng ngón tay, nốt rơi xuống đúng phím, và app chấm điểm ngay khi bạn đàn.

NHÌN LÀ BIẾT BẤM PHÍM NÀO, BẰNG NGÓN NÀO
Đàn 88 phím dựng 3D với bàn tay ảo. Nốt rơi xuống đúng phím, tay phải và tay trái khác màu. Bật bản nhạc khi bạn muốn tập đọc nốt.

LỘ TRÌNH TỪNG BƯỚC, KHÔNG CẦN BIẾT NHẠC LÝ
• Khoá Solo (8 chương): đọc nốt, nhịp, hai tay, gam và hợp âm — từ phím đầu tiên tới Für Elise.
• Khoá Đệm hát (6 chương): hợp âm tay trái và các điệu đệm Pop, Valse, Slow rock; bạn đệm, app phát giai điệu như người hát.
Mỗi bài 5–15 phút, có lý thuyết ngắn, sơ đồ phím và hoạt động luyện có chấm điểm.

ĐÀN THẬT, CHẤM ĐIỂM THẬT — KỂ CẢ ĐÀN CƠ
Bật "Nghe qua micro": PiEm nghe từng nốt bạn đàn trên đàn cơ hay đàn điện, báo đúng / sai ngay. Chế độ Chờ phím chỉ đi tiếp khi bạn bấm đúng. Âm thanh được xử lý ngay trên máy, không ghi lại, không gửi đi. Chưa có đàn? Chạm trực tiếp lên phím đàn trên màn hình.

TUTOR CHO TỪNG BÀI HÁT
25 bài từ thiếu nhi, dân ca tới cổ điển: Ngôi sao lấp lánh, Khúc hoan ca, Canon, Minuet Sol trưởng, Für Elise… Tutor chia mỗi bài thành nhiều tầng — giai điệu, bè trầm, hợp âm, hai tay — và dẫn bạn từ nghe, tập chậm tới chơi đúng tốc độ.

MỖI NGÀY 10 PHÚT
Buổi tập hằng ngày tự trộn khởi động, bài mới, ôn tập và thử thách. Giữ chuỗi ngày để tiến bộ đều. Luyện thêm kỹ năng: tìm phím, luyện ngón, đọc nốt, tiết tấu, hợp âm, gam, luyện tai.

VIẾT NHẠC CỦA RIÊNG BẠN
Sửa nốt trên khuông, thêm bè, hợp âm và lời. Xuất PDF, MIDI, MusicXML, WAV; chia sẻ bằng link hoặc mời bạn bè sửa chung.

CHO GIÁO VIÊN VÀ HỌC TRÒ
Giáo viên mở lớp, giao bài kèm hạn nộp và xem tiến độ từng học trò. Học trò vào lớp bằng mã 6 ký tự.

MIỄN PHÍ ĐỂ BẮT ĐẦU
4 chương đầu khoá Solo, chương 1 khoá Đệm hát và các bài hát Cơ bản đều miễn phí, không cần tài khoản. PiEm Pro mở toàn bộ khoá học, thư viện bài hát, sáng tác nhiều bè và đồng bộ trên tối đa 3 thiết bị (Android, Windows, macOS).

LƯU Ý
• Trên Android, PiEm chấm điểm qua micro hoặc chạm màn hình; kết nối đàn MIDI qua USB hiện có trên bản Windows và macOS.
• Thư viện bài hát là các giai điệu kinh điển, dân ca và thiếu nhi.

Hỗ trợ: dainndev@gmail.com · https://piano.dainn.online
```

*(≈ 2.200 ký tự. Phần "PiEm Pro…" và cách mua phải sửa theo quyết định #1. Trước khi nộp, mở bản Android kiểm lại từng câu: sáng tác / xuất / lớp học / chia sẻ có đủ trên Android không.)*

## Ảnh và đồ hoạ

**Biểu tượng:** 512×512 PNG, dùng icon app hiện tại.

**Feature graphic (1024×500) — brief:**
- Nền tối (giống giao diện app), bên phải là đàn 3D chéo góc với **bàn tay ảo** đang bấm, vài **nốt rơi** xanh dương / cam phía trên.
- Bên trái chữ lớn: **"Học piano mỗi ngày, như chơi game"**, dòng nhỏ: "Chấm điểm qua micro · Không cần biết nhạc lý".
- Không chữ trong 15% mép (Play có thể cắt); không nút "Tải ngay", không giá, không "Số 1".

**Ảnh chụp màn hình điện thoại** (dọc hoặc ngang theo giao diện thực tế, tối thiểu 2, nên 6–8) — chụp từ bản Android thật:

| # | Màn hình | Chú thích trên ảnh |
|---|---|---|
| 1 | Đàn 3D + bàn tay ảo + nốt rơi | Nhìn là biết bấm phím nào, ngón nào |
| 2 | Lộ trình khoá Solo (chương, sao) | Lộ trình từng bước, không cần nhạc lý |
| 3 | Đang chơi với micro, nốt đúng sáng xanh | Đàn cơ cũng được chấm điểm qua micro |
| 4 | Chờ phím đang dừng ở một nốt | Bấm đúng mới đi tiếp |
| 5 | Tutor một bài (các tầng) | Tutor chia bài hát thành từng tầng |
| 6 | Tab Hôm nay + chuỗi ngày | Mỗi ngày 10 phút, giữ chuỗi ngày |
| 7 | Khoá Đệm hát (hợp âm tay trái) | Học đệm hát bằng tay trái |
| 8 | Lớp học (màn tiến độ học trò) | Cho giáo viên và học trò |

**Ảnh máy tính bảng** 7" và 10": dùng cùng bộ, chụp trên tablet / giả lập.

**Video quảng bá (YouTube, tuỳ chọn):** dựng từ V01 + V02 + V03 trong `video-scripts.md`, 30 giây, quay ngang.

## Phân loại

- **Danh mục:** Giáo dục (Education). Thẻ gợi ý: Âm nhạc, Học tập.
- **Thông tin liên hệ:** dainndev@gmail.com · https://piano.dainn.online · Chính sách quyền riêng tư: https://piano.dainn.online/privacy
- **Quảng cáo trong app:** Không.
- **Mua hàng trong app:** theo quyết định #1.

## Phân loại nội dung (IARC) — gợi ý câu trả lời

Giống bản Microsoft Store (`release/store/listing.md`):
- Bạo lực / tình dục / ngôn từ / chất cấm / cờ bạc: **Không**.
- Người dùng tương tác / chia sẻ nội dung: **Có** — chia sẻ bài tự sáng tác bằng link, mời sửa chung, lớp học giáo viên – học trò. Có báo cáo vi phạm, quản trị xoá link.
- Chia sẻ vị trí: **Không**.
- Mua hàng số: **Có** (nếu bản Play bán Pro).
- Trình duyệt web không giới hạn: **Không**.

## An toàn dữ liệu (Data safety) — nháp

Dựa trên `legal/privacy.vi.md` (cập nhật 23/11/2026) và quyền Android hiện tại (`INTERNET`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `REQUEST_INSTALL_PACKAGES` — quyền cuối sẽ bỏ ở bản Play).

**Thu thập / chia sẻ** (chỉ khi người dùng tạo tài khoản; dùng cơ bản không cần tài khoản):

| Loại dữ liệu (theo Play) | Thu thập | Chia sẻ với bên thứ ba | Mục đích | Bắt buộc? |
|---|---|---|---|---|
| Thông tin cá nhân → Email | Có | Có — Resend (gửi email thay mặt PiEm; có thể khai là "nhà cung cấp dịch vụ", không tính là chia sẻ) | Quản lý tài khoản, liên lạc | Bắt buộc nếu tạo tài khoản |
| Thông tin cá nhân → Tên | Có (tên hiển thị nếu đặt) | Không | Quản lý tài khoản | Tuỳ chọn |
| Thông tin cá nhân → Mã người dùng (Google ID khi đăng nhập Google) | Có | Không | Quản lý tài khoản | Tuỳ chọn |
| Thông tin tài chính → Lịch sử mua hàng | Có (mã đơn, gói, số tiền, thời điểm; **không** số thẻ / tài khoản ngân hàng) | PayOS xử lý thanh toán (nhà cung cấp dịch vụ) | Chức năng app, chứng từ | Khi mua |
| Hoạt động trong app → Nội dung người dùng tạo | Có (bài sáng tác, lịch sử sửa, link chia sẻ) | Không | Chức năng app (đồng bộ, chia sẻ) | Tuỳ chọn |
| Hoạt động trong app → Tương tác trong app | Có (tiến độ học, lớp học, cài đặt nhắc) | Không | Chức năng app | Tuỳ chọn |
| Thông tin & hiệu năng app / Thiết bị | Có — nhật ký máy chủ (IP, thời điểm, đường dẫn, 30 ngày); loại thiết bị / trình duyệt từ User-Agent cho thông báo đăng nhập mới | Không | Bảo mật, chống lạm dụng | — |
| Ảnh & video / Tệp | PDF / ảnh gửi nhận dạng **chỉ bản web**, Android chưa có | — | — | — |
| **Âm thanh (micro)** | **Không thu thập** — xử lý tức thời trên thiết bị, không ghi lại, không gửi đi | Không | — | — |
| Thống kê (Umami) | Nếu bật trong bản Android: sự kiện ẩn danh (trang, tên sự kiện, ngôn ngữ, cỡ màn hình, utm), không cookie, có nút tắt | Không (tự host) | Phân tích | Tắt được |

**Bảo mật:** dữ liệu mã hoá khi truyền (HTTPS) — **Có**. Người dùng yêu cầu xoá dữ liệu được — **Có** (trong app: Cài đặt → Tài khoản; web: https://piano.dainn.online/account). Đơn mua giữ theo luật kế toán sau khi xoá tài khoản — ghi rõ ở phần giải thích.

**Lưu ý:** Chính sách quyền riêng tư nói "không đo lường / phân tích mặc định". Nếu bản Play gửi Umami, phải khai mục phân tích và cập nhật chính sách cho khớp.

## Danh sách việc trước khi nộp

- [ ] Chốt quyết định #1–#6.
- [ ] Build AAB (Play yêu cầu Android App Bundle), targetSdk theo yêu cầu hiện hành (đang là 37, minSdk 24).
- [ ] Tạo tài khoản nhà phát triển Google Play; với tài khoản cá nhân mới, Play yêu cầu thử nghiệm kín (closed testing) với một số người thử trong một khoảng thời gian trước khi lên production — kiểm lại điều kiện hiện hành và tuyển người thử sớm (giáo viên đối tác, người dùng APK hiện tại).
- [ ] Chụp ảnh từ bản Android thật, viết lại mô tả theo đúng những gì bản Android có.
- [ ] Sau khi lên Play: sửa landing / bài đăng "Android (APK từ web)" → thêm link Play, gắn `utm_source=store`.
