# Chính sách quyền riêng tư PiEm

> **BẢN NHÁP — chưa có hiệu lực pháp lý.** Cần luật sư xem lại (Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân;
> GDPR nếu bán ra quốc tế) trước khi mở tài khoản cho người dùng. Các chỗ trong ngoặc vuông cần điền / xác nhận.

Phiên bản 0.2 (bản nháp) · Cập nhật: 23/11/2026 · English: `privacy.en.md`

Bên kiểm soát và xử lý dữ liệu: Nguyễn Hoàng Anh, 173/20 Bình Lợi Trung, Bình Thạnh, TP. Hồ Chí Minh, dainndev@gmail.com ("chúng tôi").

## 1. Nguyên tắc

- **Không cần tài khoản để dùng cơ bản.** Phát bài, luyện tập, bài học cơ bản, sáng tác lưu trên máy chạy hoàn toàn
  trên thiết bị của bạn; chúng tôi không nhận dữ liệu nào từ các tính năng đó.
- **Thu thập tối thiểu**: chỉ dữ liệu cần để chạy tính năng bạn dùng (email, bài, tiến độ học — xem mục 3).
- **Không quảng cáo, không bán dữ liệu, không đo lường / phân tích mặc định.** Nếu sau này thêm đo lường, nó sẽ tự
  vận hành, ẩn danh và có nút tắt.

## 2. Dữ liệu chỉ nằm trên thiết bị của bạn

Cài đặt, ngôn ngữ, tiến độ học (`localStorage`), bài sáng tác lưu trên máy (IndexedDB), bộ nhớ đệm nhận dạng PDF của
bản desktop. Âm thanh micro (tính năng "Nghe qua micro") và hình camera chỉ được xử lý tức thời trên máy, **không ghi
lại, không gửi đi**. Bạn xoá được bằng cách xoá dữ liệu trang web / gỡ ứng dụng.

## 3. Dữ liệu chúng tôi xử lý khi bạn dùng tài khoản / dịch vụ máy chủ

| Dữ liệu | Mục đích | Lưu bao lâu |
|---|---|---|
| Email; mã định danh Google (nếu đăng nhập bằng Google); tên hiển thị (nếu bạn đặt) | Đăng nhập, liên hệ về tài khoản | Tới khi bạn xoá tài khoản |
| Phiên đăng nhập: mã phiên đã băm (SHA-256), thời điểm tạo / dùng gần nhất / hết hạn; cookie `piem_session` (HttpOnly) | Giữ bạn đăng nhập, đăng xuất từ xa | Tới khi hết hạn / đăng xuất |
| Mã đăng nhập một lần qua email (đã băm) | Xác minh email | 15 phút |
| Bài sáng tác và lịch sử sửa; danh sách người được mời (email); link chia sẻ | Đồng bộ, chia sẻ, sửa chung | Tới khi bạn xoá; bài đã xoá nằm trong thùng rác 30 ngày |
| Tiến độ học | Đồng bộ giữa các thiết bị | Tới khi bạn xoá tài khoản |
| Tệp PDF / ảnh gửi để nhận dạng (bản web) và kết quả | Nhận dạng bản nhạc | 30 ngày |
| Nhật ký kỹ thuật của máy chủ (địa chỉ IP, thời điểm, đường dẫn yêu cầu) | An ninh, chống lạm dụng, sửa lỗi | 30 ngày |
| Đơn mua Pro: mã đơn hàng, gói, số tiền, trạng thái, thời hạn Pro — **không lưu số thẻ / tài khoản ngân hàng** | Cấp quyền Pro, hoá đơn, hoàn tiền | Theo quy định kế toán / thuế |

Cơ sở xử lý: sự đồng ý của bạn khi tạo tài khoản và thực hiện hợp đồng (cung cấp dịch vụ bạn yêu cầu), theo Nghị định
13/2023/NĐ-CP. Chúng tôi **không** xử lý dữ liệu cá nhân nhạy cảm, trừ trường hợp người dùng là trẻ em (xem mục 7).

## 4. Bên thứ ba tham gia xử lý

- **Cloudflare** (đường hầm / mạng phân phối cho https://piano.dainn.online) — chuyển tiếp lưu lượng.
- **Google** — chỉ khi bạn chọn đăng nhập bằng Google.
- **Resend** (dịch vụ gửi email, máy chủ ở nước ngoài) — nhận địa chỉ email và nội dung thư để gửi mã đăng nhập và
  lời mời sửa chung.
- **jsDelivr** (CDN) — ứng dụng tải âm mẫu nhạc cụ khi bài cần; **GitHub** — kiểm tra và tải bản cập nhật. Các dịch vụ
  này thấy địa chỉ IP của bạn khi tải tệp, không nhận dữ liệu tài khoản.
- **PayOS** (cổng thanh toán VietQR / chuyển khoản) — nhận mã đơn hàng, số tiền và mô tả gói khi bạn mua Pro. Chúng
  tôi không nhận và không lưu thông tin tài khoản ngân hàng hay số thẻ của bạn.

Một số bên trên đặt máy chủ ở nước ngoài → có thể có **chuyển dữ liệu cá nhân ra nước ngoài**; chúng tôi lập hồ sơ
đánh giá tác động theo Nghị định 13/2023/NĐ-CP. [Cần luật sư xác nhận thủ tục.] Máy chủ chính của PiEm đặt tại
Việt Nam.

## 5. Quyền của bạn

Theo Nghị định 13/2023/NĐ-CP, bạn có quyền được biết, đồng ý / rút lại đồng ý, truy cập, chỉnh sửa, xoá, hạn chế xử
lý, phản đối xử lý, khiếu nại và yêu cầu bồi thường. Cụ thể trong PiEm:

- **Tải về toàn bộ dữ liệu** của tài khoản (tệp JSON gồm hồ sơ, bài sáng tác, tiến độ học, lớp học) trong cửa sổ
  Tài khoản của app.
- **Xoá tài khoản** trong Cài đặt → Tài khoản: xoá tài khoản, phiên, bài, lịch sử, link chia sẻ và tiến độ trên máy
  chủ. [Dự kiến: 7 ngày chờ có thể huỷ.] Bản sao lưu chứa dữ liệu cũ được xoá theo chu kỳ trong 30 ngày.
- Sửa tên hiển thị / email trong ứng dụng; yêu cầu khác gửi tới dainndev@gmail.com — chúng tôi trả lời trong thời hạn
  pháp luật quy định ([72 giờ] với yêu cầu rút đồng ý / xoá theo Nghị định 13 — cần luật sư xác nhận).

## 6. Bảo mật

HTTPS cho mọi kết nối; mã phiên và mã đăng nhập chỉ lưu dạng băm; cookie phiên HttpOnly, Secure. Nếu xảy ra vi phạm
dữ liệu cá nhân, chúng tôi thông báo cho cơ quan có thẩm quyền (Bộ Công an — A05) trong 72 giờ và cho người dùng bị
ảnh hưởng theo quy định.

## 7. Trẻ em

Ứng dụng có bài học cho cả trẻ em. Trẻ em có thể dùng PiEm **không cần tài khoản** (không gửi dữ liệu nào cho chúng
tôi). Người dưới 16 tuổi chỉ tạo tài khoản khi có sự đồng ý của cha mẹ / người giám hộ. [Cơ chế xác minh — cần luật sư.]

## 8. Thay đổi chính sách

Thay đổi quan trọng được báo trong ứng dụng hoặc qua email trước khi có hiệu lực.

## 9. Liên hệ

dainndev@gmail.com
