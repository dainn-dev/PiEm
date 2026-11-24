# Chính sách quyền riêng tư PiEm

Cập nhật: 25/11/2026

## 1. Nguyên tắc

- **Không cần tài khoản để dùng cơ bản.** Phát bài, luyện tập, bài học cơ bản, sáng tác lưu trên máy chạy hoàn toàn
  trên thiết bị của bạn; chúng tôi không nhận dữ liệu nào từ các tính năng đó.
- **Thu thập tối thiểu**: chỉ dữ liệu cần để chạy tính năng bạn dùng (email, bài, tiến độ học — xem mục 3).
- **Không quảng cáo, không bán dữ liệu, không dùng công cụ theo dõi của bên thứ ba** (Google Analytics, pixel quảng
  cáo Facebook / TikTok…). Chúng tôi chỉ đếm **thống kê sử dụng ẩn danh** bằng hệ thống tự vận hành, không cookie,
  không gắn với tài khoản, và bạn tắt được bất cứ lúc nào (mục 3a).

## 2. Dữ liệu chỉ nằm trên thiết bị của bạn

Cài đặt, ngôn ngữ, tiến độ học (`localStorage`), bài sáng tác lưu trên máy (IndexedDB), bộ nhớ đệm nhận dạng PDF của
bản desktop; mã giới thiệu bạn bè và nguồn truy cập (`utm_*`) của lần đầu bạn vào trang qua một link (giữ 60 ngày);
lựa chọn bật / tắt thống kê ẩn danh. Âm thanh micro (tính năng "Nghe qua micro") và hình camera chỉ được xử lý tức thời trên máy, **không ghi
lại, không gửi đi**. Bạn xoá được bằng cách xoá dữ liệu trang web / gỡ ứng dụng.

## 3. Dữ liệu chúng tôi xử lý khi bạn dùng tài khoản / dịch vụ máy chủ

| Dữ liệu | Mục đích | Lưu bao lâu |
|---|---|---|
| Email; mã định danh Google (nếu đăng nhập bằng Google); tên hiển thị (nếu bạn đặt); mật khẩu (nếu bạn đặt — chỉ lưu dạng băm Argon2id, không ai đọc được mật khẩu gốc) | Đăng nhập, liên hệ về tài khoản | Tới khi bạn xoá tài khoản |
| Phiên đăng nhập: mã phiên đã băm (SHA-256), thời điểm tạo / dùng gần nhất / hết hạn; cookie `piem_session` (HttpOnly) | Giữ bạn đăng nhập, đăng xuất từ xa | Tới khi hết hạn / đăng xuất |
| Mã đăng nhập một lần qua email (đã băm) | Xác minh email | 15 phút |
| Bài sáng tác và lịch sử sửa; danh sách người được mời (email); link chia sẻ | Đồng bộ, chia sẻ, sửa chung | Tới khi bạn xoá; bài đã xoá nằm trong thùng rác 30 ngày |
| Tiến độ học | Đồng bộ giữa các thiết bị | Tới khi bạn xoá tài khoản |
| Thông báo trong app: tin gửi riêng cho bạn (bài giao mới, lịch học, gói Pro sắp hết hạn, đăng nhập trên thiết bị mới — kèm loại thiết bị / trình duyệt lấy từ User-Agent, đổi mật khẩu…), trạng thái đã đọc / đã ẩn của tin chung | Báo cho bạn việc liên quan tới tài khoản, lớp học | Tin riêng 90 ngày; trạng thái tin chung tới khi bạn xoá tài khoản |
| Cài đặt nhắc: lịch luyện tập, giờ nhắc giữ chuỗi, có nhận email lớp học hay không | Dùng chung cài đặt trên các thiết bị. Thông báo nhắc do chính thiết bị của bạn hẹn giờ; lựa chọn "nhắc trên thiết bị này" chỉ lưu trên thiết bị | Tới khi bạn xoá tài khoản |
| Lớp học: lớp, học sinh, bài giao, lịch học do giáo viên đặt | Học theo lớp, nhắc trước giờ học | Tới khi giáo viên xoá lớp / lịch, hoặc bạn rời lớp / xoá tài khoản |
| Tệp PDF / ảnh gửi để nhận dạng (bản web) và kết quả | Nhận dạng bản nhạc | 30 ngày |
| Nhật ký kỹ thuật của máy chủ (địa chỉ IP, thời điểm, đường dẫn yêu cầu) | An ninh, chống lạm dụng, sửa lỗi | 30 ngày |
| Giới thiệu bạn bè: mã giới thiệu của bạn; ai đã giới thiệu bạn / bạn đã giới thiệu ai (liên kết giữa hai tài khoản); thời điểm và số ngày Pro được thưởng | Ghi nhận lượt giới thiệu, cộng ngày Pro cho cả hai bên, chống lạm dụng (tối đa 12 lần thưởng / năm) | Tới khi bạn xoá tài khoản; khi một bên xoá tài khoản, lượt giới thiệu được giữ ở dạng **không còn gắn với tài khoản đó** để tính giới hạn thưởng |
| Mã khuyến mãi bạn đã dùng, thời điểm dùng | Mỗi mã chỉ dùng một lần / người, giới hạn số lượt | Tới khi bạn xoá tài khoản |
| "AI xem ô" (gói Pro): thời điểm mỗi lần dùng | Tính hạn mức số ô mỗi tháng | Tới khi bạn xoá tài khoản. Kết quả đề xuất của AI được lưu đệm theo mã băm của ảnh, **không gắn với tài khoản**; ảnh không được lưu |
| Đơn mua Pro: mã đơn hàng, gói, số tiền, trạng thái, thời điểm, email lúc mua — **không lưu số thẻ / tài khoản ngân hàng** | Cấp quyền Pro, chứng từ, hoàn tiền, nghĩa vụ kế toán / thuế | Theo thời hạn pháp luật kế toán, thuế quy định, kể cả sau khi xoá tài khoản |

### 3a. Thống kê sử dụng ẩn danh

Để biết người dùng tìm đến PiEm từ đâu và tính năng nào hữu ích, trang web và ứng dụng gửi **sự kiện ẩn danh** tới
hệ thống thống kê Umami do chúng tôi **tự vận hành trên máy chủ của PiEm** (không chia sẻ cho bên nào khác):

- **Có gửi**: trang đã xem (kèm tham số `utm_*` của link quảng bá) và trang web dẫn tới; ngôn ngữ, cỡ màn hình, loại
  trình duyệt / hệ điều hành; tên sự kiện — mở app, bấm tải app, đăng ký / đăng nhập (chỉ cách đăng nhập), xem bảng
  nâng cấp, bắt đầu / hoàn tất thanh toán (gói), học xong bài (mã bài); phiên bản và nền tảng của app.
- **Không gửi**: email, tên, mã tài khoản, nội dung bài của bạn, âm thanh micro. Không dùng cookie. Địa chỉ IP chỉ dùng
  tức thời để đoán quốc gia và gom các lượt xem thành một phiên (băm cùng một giá trị bí mật đổi định kỳ), **không lưu
  lại**; không thể dùng dữ liệu này để nhận ra bạn.
- **Lưu**: tối đa 12 tháng, chỉ ở dạng số liệu tổng hợp được dùng để cải thiện sản phẩm.
- **Tắt**: trong app — Cài đặt → Thông tin → bỏ chọn "Gửi thống kê sử dụng ẩn danh"; trên trang web — nút "Thống kê ẩn
  danh" ở cuối trang. Trình duyệt bật *Do Not Track* hoặc *Global Privacy Control* thì không gửi gì.

Cơ sở xử lý: sự đồng ý của bạn khi tạo tài khoản và thực hiện hợp đồng (cung cấp dịch vụ bạn yêu cầu), theo Nghị định
13/2023/NĐ-CP. Chúng tôi **không** xử lý dữ liệu cá nhân nhạy cảm, trừ trường hợp người dùng là trẻ em (xem mục 7).

## 4. Bên thứ ba tham gia xử lý

- **Cloudflare** (đường hầm / mạng phân phối cho https://piano.dainn.online) — chuyển tiếp lưu lượng.
- **Google** — chỉ khi bạn chọn đăng nhập bằng Google.
- **Anthropic** (mô hình AI Claude, máy chủ ở nước ngoài; có thể qua đơn vị trung gian cung cấp kết nối API) — chỉ khi
  bạn bấm "AI xem ô" trong màn hình kiểm tra bản nhận dạng PDF (gói Pro): nhận ảnh cắt của **một ô nhịp** và nốt nhạc
  máy đã đọc được trong ô đó, **không kèm email hay thông tin tài khoản**.
- **Resend** (dịch vụ gửi email, máy chủ ở nước ngoài) — nhận địa chỉ email và nội dung thư để gửi mã đăng nhập, lời
  mời sửa chung, biên nhận thanh toán và thư thông báo: gói Pro sắp / đã hết hạn, đăng nhập trên thiết bị mới, đổi mật
  khẩu, link chia sẻ bị gỡ, hoàn tiền; bài giao mới và lịch học đổi / nghỉ (tắt được ở Cài đặt → Thông báo).
- **jsDelivr** (CDN) — ứng dụng tải âm mẫu nhạc cụ khi bài cần; **GitHub** — kiểm tra và tải bản cập nhật. Các dịch vụ
  này thấy địa chỉ IP của bạn khi tải tệp, không nhận dữ liệu tài khoản.
- **PayOS** (cổng thanh toán VietQR / chuyển khoản) — nhận mã đơn hàng, số tiền và mô tả gói khi bạn mua Pro. Chúng
  tôi không nhận và không lưu thông tin tài khoản ngân hàng hay số thẻ của bạn.

Một số bên trên đặt máy chủ ở nước ngoài → có thể có **chuyển dữ liệu cá nhân ra nước ngoài**; chúng tôi lập hồ sơ
đánh giá tác động theo Nghị định 13/2023/NĐ-CP. Máy chủ chính của PiEm đặt tại
Việt Nam. Thông tin tài khoản (email, tên, gói) và đơn hàng được sao sang hệ thống quản trị nội bộ (CMS) chạy
cùng máy chủ đó, chỉ người quản trị PiEm truy cập, để chăm sóc khách hàng và xử lý hoàn tiền; khi bạn xoá tài
khoản, bản sao tài khoản trong CMS cũng bị xoá.

## 5. Quyền của bạn

Theo Nghị định 13/2023/NĐ-CP, bạn có quyền được biết, đồng ý / rút lại đồng ý, truy cập, chỉnh sửa, xoá, hạn chế xử
lý, phản đối xử lý, khiếu nại và yêu cầu bồi thường. Cụ thể trong PiEm:

- **Tải về toàn bộ dữ liệu** của tài khoản (tệp JSON gồm hồ sơ, bài sáng tác, tiến độ học, lớp học, đơn mua) trong cửa sổ
  Tài khoản của app.
- **Xoá tài khoản** trong ứng dụng (Cài đặt → Tài khoản) hoặc trên web tại https://piano.dainn.online/account (đăng
  nhập → "Xoá tài khoản") — không cần cài lại ứng dụng. Thao tác này xoá tài khoản, phiên, bài, lịch sử, link chia sẻ và tiến độ trên máy
  chủ. Bản sao lưu chứa dữ liệu cũ được xoá theo chu kỳ trong 30 ngày. Riêng **đơn mua Pro** (mã đơn, gói, số tiền,
  thời điểm, email lúc mua) là chứng từ thanh toán nên được giữ theo thời hạn pháp luật kế toán, thuế, tách khỏi tài
  khoản đã xoá, chỉ dùng cho kế toán, hoàn tiền và giải quyết khiếu nại.
- Không đăng nhập được nữa (mất email…)? Gửi yêu cầu xoá tới dainndev@gmail.com từ email của tài khoản.
- Sửa tên hiển thị / email trong ứng dụng; yêu cầu khác gửi tới dainndev@gmail.com — chúng tôi trả lời trong thời hạn
  pháp luật quy định.

## 6. Bảo mật

HTTPS cho mọi kết nối; mật khẩu, mã phiên và mã đăng nhập chỉ lưu dạng băm; đổi / đặt lại mật khẩu sẽ đăng xuất
các thiết bị khác; cookie phiên HttpOnly, Secure. Nếu xảy ra vi phạm
dữ liệu cá nhân, chúng tôi thông báo cho cơ quan có thẩm quyền (Bộ Công an — A05) trong 72 giờ và cho người dùng bị
ảnh hưởng theo quy định.

## 7. Trẻ em

Ứng dụng có bài học cho cả trẻ em. Trẻ em có thể dùng PiEm **không cần tài khoản** (không gửi dữ liệu nào cho chúng
tôi). Người dưới 16 tuổi chỉ tạo tài khoản khi có sự đồng ý của cha mẹ / người giám hộ.

## 8. Thay đổi chính sách

Thay đổi quan trọng được báo trong ứng dụng hoặc qua email trước khi có hiệu lực.

## 9. Liên hệ

Bên kiểm soát và xử lý dữ liệu ("chúng tôi"): Nguyễn Hoàng Anh

- Địa chỉ: 173/20 Bình Lợi Trung, Bình Thạnh, TP. Hồ Chí Minh
- Điện thoại: 0961 645 096
- Email: dainndev@gmail.com
