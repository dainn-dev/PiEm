# piem-server — server cho bản web

- **OMR**: nhận PDF/ảnh bản nhạc, chạy [Audiveris](https://github.com/Audiveris/audiveris) (crate `omr`), trả MusicXML (`.mxl`).
- **Tài khoản / bài sáng tác / chia sẻ / tiến độ học** (`src/account/`, SQLite qua `rusqlite` bản đóng gói): xem bên dưới.
  Client TypeScript: `web/src/account/` (`api.ts`, `session.ts`).

```sh
npm run server                     # = cargo run -p piem-server --release, nghe 127.0.0.1:8787
npm run dev                        # Vite proxy /api → 127.0.0.1:8787
```

Cần cài Audiveris 5.x (hoặc đặt `AUDIVERIS` trỏ tới file chạy) cho OMR; không có thì phần tài khoản vẫn chạy.
Thử đăng nhập khi dev: `PIEM_DEV=1 npm run server` (mã đăng nhập in ra log và trả trong `devCode`).

| Biến môi trường | Mặc định | |
|---|---|---|
| `PIEM_ADDR` (hoặc `PIEM_OMR_ADDR`) | `127.0.0.1:8787` | địa chỉ nghe |
| `PIEM_OMR_CACHE` | `<temp>/piem-omr-cache` | cache `.mxl`, khoá sha256(phiên bản Audiveris + nội dung file) |
| `PIEM_OMR_WORK` | `<temp>/piem-omr-server` | thư mục tạm (xoá sau mỗi job và khi khởi động) |
| `PIEM_OMR_TTL_MIN` | `15` | job đã xong bị xoá sau N phút |
| `PIEM_DB` | `piem.db` cạnh file chạy | file SQLite (migration tự chạy khi khởi động) |
| `PIEM_PUBLIC_URL` | `http://localhost:5173` | gốc trang web: link trong email, link chia sẻ, CORS |
| `PIEM_ALLOWED_ORIGINS` | | origin khác được gọi API (phẩy ngăn cách); origin của `PIEM_PUBLIC_URL` và app Tauri luôn được phép |
| `PIEM_SMTP_HOST` / `_PORT` / `_USER` / `_PASS` / `_FROM` | | gửi mã đăng nhập (465 = TLS, khác = STARTTLS; `PIEM_SMTP_TLS=none` chỉ để thử). Không có → in mã ra log |
| `PIEM_RESEND_API_KEY` / `PIEM_RESEND_FROM` | | gửi mã bằng Resend (ưu tiên); `PIEM_RESEND_FROM` phải là địa chỉ đã verify domain (ví dụ: PiEm <you@resend.com>). Bỏ trống = dùng SMTP hoặc log. |
| `PIEM_GOOGLE_CLIENT_ID` | | bật đăng nhập Google (kiểm `aud` của ID token) |
| `PIEM_RECAPTCHA_SITE_KEY` / `PIEM_RECAPTCHA_SECRET` | | bật Google reCAPTCHA v2 (cần cả hai) cho đăng ký, gửi mã đăng nhập, quên mật khẩu, đăng nhập mật khẩu. Trong trang quản trị reCAPTCHA thêm tên miền web + `tauri.localhost` + `localhost` (app máy tính / Android). App cũ không gửi captcha → nhận lỗi `captcha_required` (nhắc cập nhật) |
| `PIEM_TRUST_PROXY` | `0` | `1`: lấy IP khách từ `X-Real-IP` (sau nginx) để giới hạn tần suất |
| `PIEM_DEV` | `0` | `1`: trả `devCode` khi xin mã — **không** dùng khi chạy công khai |
| `PIEM_CONTENT_OPEN` | `0` | `1`: bản xem trước, mở hết — phát gói nội dung Pro cho mọi người **và tắt mọi giới hạn Free / Pro** (Free được lưu bài, tạo link chia sẻ, mời sửa chung; OMR không cần đăng nhập, không giới hạn trang) |

## API OMR

| | | |
|---|---|---|
| `POST /api/omr` | multipart, trường `file` (PDF/PNG/JPEG/TIFF, ≤ 30 MB) | `202 { jobId }` (áp gói: thêm `pages`, `omrPagesUsed`, `omrPagesLimit`) |
| `GET /api/omr/{id}` | | `{ stage, message, fraction?, elapsed, name, cached?, error? }` |
| `GET /api/omr/{id}/result` | | byte `.mxl` (`application/vnd.recordare.musicxml`), header `X-Omr-Cached`, `X-Omr-Name`; `409` nếu chưa xong |
| `DELETE /api/omr/{id}` | huỷ, giết Audiveris nếu đang chạy | `204` |
| `GET /api/omr/health` | | `{ ok, reason?, engine?, queued, running }` |

Chỉ chạy một Audiveris một lúc (hàng đợi FIFO, tối đa 20 job chờ). Lỗi trả `{ error }` (tiếng Việt).

Hạn mức theo gói (khi `PIEM_CONTENT_OPEN` tắt): `POST /api/omr` cần đăng nhập (Bearer hoặc cookie `piem_session`)
→ không có / hết phiên: `401 { error, code: "sign_in_required" }`. Mỗi tháng (giờ Việt Nam) Free 3 trang, Pro / dùng
thử 200 trang; số trang = số trang PDF (duyệt cây trang bằng `lopdf`), TIFF nhiều trang đếm từng trang, PNG / JPEG = 1.
Vượt → `403 { error, code: "omr_quota", pages, used, limit, remaining, resets }` (kiểm trước cả Audiveris). Trừ lượt
khi job vào hàng đợi; hoàn khi huỷ lúc còn chờ, khi server không nhận được job (chưa có Audiveris / hàng đợi đầy) hoặc
khi kết quả lấy từ cache; job đã chạy Audiveris (kể cả lỗi / bị huỷ giữa chừng) vẫn tính. Lượt còn lại: `GET
/api/license` → `omrPagesUsed`, `omrPagesLimit`, `omrPagesResets` (bảng `omr_usage`, migration 6).

## API tài khoản / bài / chia sẻ

Lỗi luôn là JSON `{ error, … }` (tiếng Việt). Phiên: `Authorization: Bearer <token>` hoặc cookie `piem_session`
(HttpOnly, Secure, SameSite=Lax, Path=/api). Token 256 bit ngẫu nhiên, DB chỉ lưu SHA-256; phiên trượt 180 ngày.
429 kèm header `Retry-After` và trường `retryAfter` (giây).

| | | |
|---|---|---|
| `GET /api/auth/config` | | `{ googleClientId, emailDelivery: 'smtp'\|'log', dev }` |
| `POST /api/auth/email` | `{ email }` | gửi mã 6 số + link (15 phút, 5 lần thử) → `{ ok, devCode? }` |
| `POST /api/auth/email/verify` | `{ email, code }` | `{ token, user, expires }` + cookie; sai mã → 400 `{ error, attemptsLeft }` |
| `GET /api/auth/email/link?token=` | link trong email | cookie + 303 về `PIEM_PUBLIC_URL/?login=ok` (hỏng: `?login=expired`) |
| `POST /api/auth/google` | `{ idToken }` | `{ token, user, expires }` + cookie (JWKS Google cache theo `Cache-Control`) |
| `POST /api/auth/logout` | | 204 |
| `GET /api/me` · `DELETE /api/me` | | `{ id, email, name?, created }` · 204 (xoá tài khoản + mọi dữ liệu) |
| `GET /api/pieces?since=` | | `{ pieces: [{ id, title, rev, modified, deleted, owner, role, size }] }` (cả bài được mời sửa) |
| `GET /api/pieces/{id}` | | `{ id, rev, data, title, modified, deleted, role }` |
| `PUT /api/pieces/{id}` | `{ baseRev, data }` | 200 `{ rev, modified }` · 409 `{ error, rev, data, deleted }` (bài mới: `baseRev` 0) · người ghi gói Free → 403 `{ error, code: "pro_required" }` |
| `DELETE /api/pieces/{id}` | | xoá mềm (chỉ chủ bài, thùng rác 30 ngày; PUT lại khôi phục) → 204 |
| `GET /api/pieces/{id}/history` | | `{ history: [{ rev, modified, size, author }] }` (30 ngày) |
| `GET /api/pieces/{id}/history/{rev}` | | `{ rev, modified, data }` |
| `POST /api/pieces/{id}/shares` | `{ mode: 'snapshot'\|'live', allowDownload }` | 201 `{ code, url, mode, allowDownload, created, rev }`; chủ bài gói Free → 403 `{ error, code: "pro_required" }` |
| `GET /api/pieces/{id}/shares` | | `{ shares: [...] }` |
| `DELETE /api/shares/{code}` | | 204 |
| `GET /api/s/{code}` | công khai | `{ title, composer, data, allowDownload, mode, rev }`; link tắt / bài xoá → 404 |
| `POST /api/pieces/{id}/collaborators` | `{ email }` | 201 `{ email, added }` (quyền sửa); chủ bài gói Free → 403 `{ error, code: "pro_required" }` |
| `GET /api/pieces/{id}/collaborators` | | `{ owner, collaborators: [{ email, added }] }` |
| `DELETE /api/pieces/{id}/collaborators/{email}` | | 204 (chủ bài bỏ ai cũng được; người được mời tự rời) |
| `GET /api/progress` · `PUT /api/progress` | `{ baseRev, data }` (≤ 1 MB) | `{ rev, modified, data }` · 200 `{ rev, modified }` / 409 `{ error, rev, data }` |
| `GET /api/license` | | `{ plan, expires, trialUsed, enforced, trialDays, features, token, omrPagesUsed, omrPagesLimit, omrPagesResets }` (`omrPagesLimit` null khi không áp gói) |

Giới hạn gói Free / Pro (PLAN.md, Phần 2; chỉ khi `PIEM_CONTENT_OPEN` tắt — `enforced: true` trong `/api/license`):
**Sáng tác chỉ dành cho Pro / dùng thử** — lưu bài (`PUT /api/pieces/{id}`, xét gói của người ghi: chủ bài hay người
được mời sửa đều phải Pro), tạo link chia sẻ và mời sửa chung → Free `403 { error, code: "pro_required" }`. Đọc /
danh sách / lịch sử / xoá bài, `GET /api/me/export`, xem / tắt link, xem / bỏ lời mời và tiến độ học (`/api/progress`)
vẫn mở cho mọi gói, để người hết Pro vẫn tải về / xoá được dữ liệu; link đã tạo vẫn mở công khai. OMR như mục trên.
Lỗi gói có thêm `code` máy đọc (`pro_required`, `omr_quota` — 403; `sign_in_required` — 401) để app mở bảng Nâng cấp /
đăng nhập. `features` của Pro / dùng thử gồm `compose`.

**Chiến dịch & mã khuyến mãi** soạn trong Strapi (loại `campaign`, `promo-code`), tới máy chủ qua bản phát hành
`PUT /api/content/publish` (khoá `campaigns`, `promoCodes` — xem `src/account/content.rs`); máy chủ không còn API sửa
hai thứ này. `GET /api/campaigns/active` (popup đang chạy cho người xem), `POST /api/license/redeem` `{ code }` (đổi mã
lấy Pro, mỗi tài khoản một lần mỗi mã). Danh sách trong bản phát hành là đầy đủ: mục gỡ khỏi Strapi → chiến dịch tắt,
mã hết hạn ngay (lịch sử đổi mã giữ lại). Đối tượng chiến dịch (`targetPlan`): `all` · `free_only` (mặc định; khách và
tài khoản chưa có Pro) · `trial` (đang dùng thử) · `lapsed` (từng có Pro / dùng thử, nay hết — win-back); `trial` /
`lapsed` cần đăng nhập; giá trị khác → bản phát hành bị từ chối (400).

**Thanh toán & khuyến mãi** (`src/account/billing.rs`, `src/account/promo.rs`, migration 18). Loại mã (`kind`):
`days` (mặc định, mã cũ — tặng N ngày / trọn đời, chỉ qua `/api/license/redeem`) · `percent` (giảm 1–90 %) · `amount`
(giảm số đồng; giá sau giảm không dưới 1.000 đ) · `bonus` (mua gói tháng / năm được cộng thêm N ngày; không áp cho trọn
đời). Điều kiện tuỳ chọn: `plans`, `firstPurchaseOnly` (chưa có đơn đã thanh toán / đã hoàn), `startsAt`, `expiresAt`,
`maxUses`; mỗi tài khoản một lần. Bảng giá CMS có thể kèm **flash sale** (`salePercent` và / hoặc `saleMonth` /
`saleYear` / `saleLifetime`, `saleStartsAt`, `saleEndsAt`, `saleLabel`) — tự áp trong khoảng thời gian, không cần mã.
**Mã giảm giá không cộng dồn với sale: giá thấp hơn cho khách được áp** (mã kém hơn → `code.applied = false`, đơn tính
giá sale, mã không bị tính lượt); mã `bonus` vẫn cộng ngày khi đang sale. Lượt dùng của mã khi mua chỉ được tính khi đơn
đã thanh toán (một lần, kể cả webhook gửi lại); lúc đó không kiểm tra lại điều kiện nên `used_count` có thể vượt nhẹ
`maxUses` khi nhiều đơn cùng thanh toán. Hoàn tiền trừ cả số ngày tặng thêm. Mô tả PayOS giữ nguyên (`PiEm Pro 1 thang`…).

| | | |
|---|---|---|
| `GET /api/billing/plans` | công khai | `{ plans: [{ id, amount, original, days, sale: { label, endsAt } \| null }] }` (`amount` = giá đang bán, đã tính sale) |
| `POST /api/billing/quote` | `{ plan, code? }` (có `code` thì cần đăng nhập) | `{ plan, amount, original, discount, bonusDays, sale: { label, endsAt } \| null, code: { code, kind, value, applied } \| null }` |
| `POST /api/billing/checkout` | `{ plan, promo? }` | `{ orderCode, checkoutUrl, qrCode, amount, original, discount, bonusDays, promoCode, description, expiresAt, accountName }` — giá luôn tính lại ở máy chủ |
| `GET /api/billing/orders` · `/{orderCode}` | | `{ orderCode, plan, amount, status, created, paidAt, originalAmount, promoCode, bonusDays }` |
| `POST /api/license/redeem` | `{ code }` | `{ success, days, message }` (chỉ mã `days`) |

Lỗi mã (400, trường `code`): `promo_not_found` · `promo_expired` (+ `expiredAt`) · `promo_not_started` (+ `startsAt`) ·
`promo_used_up` · `promo_already_used` · `promo_wrong_plan` (+ `plans`) · `promo_first_purchase_only` ·
`promo_redeem_only` (mã `days` gửi lúc mua) · `promo_checkout_only` (mã giảm giá / tặng thêm gửi tới redeem).

**Giới thiệu bạn bè** (`src/account/referral.rs`, migration 17): `GET /api/me/referral` → `{ code, link, invited,
rewarded, rewardDays, earnedDays, yearlyCap }` (mã 8 ký tự tạo khi hỏi lần đầu, `link` = `PIEM_PUBLIC_URL/?ref=MÃ`).
Web gửi kèm `ref` ở `POST /api/auth/email`, `/api/auth/signup` (lưu kèm mã email, link trong thư vẫn tính),
`/api/auth/email/verify`, `/api/auth/google`; chỉ ghi nhận khi lần đó tạo tài khoản mới, không tự giới thiệu, một người
giới thiệu mỗi tài khoản. Đơn Pro thanh toán đầu tiên của người được giới thiệu → cả hai +30 ngày Pro (Pro trọn đời
không cộng), idempotent; người giới thiệu tối đa 12 lần thưởng / 365 ngày (vượt: chỉ người được giới thiệu được cộng).

**Quản trị** (`src/account/admin.rs`) — giao diện là trang "PiEm · Quản trị" trong Strapi (plugin
`cms/strapi/src/plugins/piem-admin`). Xác thực: token dịch vụ `PIEM_ADMIN_TOKEN` (≥ 24 ký tự, cùng giá trị ở CMS) qua
`Authorization: Bearer …` kèm `X-PiEm-Actor: <email người thao tác trong Strapi>` (nhật ký ghi `cms:<email>`), hoặc
người dùng đăng nhập có email trong `PIEM_ADMIN_EMAILS`. Không phải admin → 403.

| | | |
|---|---|---|
| `GET /api/admin/stats` | | `{ totalUsers, totalPieces, totalOrders, totalRevenue, activeProUsers }` |
| `GET /api/admin/users?query=` | | `[{ id, email, name, created, plan, expires }]` |
| `POST /api/admin/grant` | `{ email, plan: 'pro'\|'free', days? }` | `{ message }` (bỏ `days` = Pro không hết hạn) |
| `GET /api/admin/reports` | | `[{ id, shareCode, reason, details, createdAt, resolved, pieceTitle }]` (100 mới nhất) |
| `POST /api/admin/reports/{id}/dismiss` | | 204 — báo cáo không vi phạm, giữ link |
| `DELETE /api/admin/shares/{code}` | | 204 — gỡ link vi phạm, các báo cáo của link → đã xử lý |
| `GET /api/admin/logs` | | `[{ id, adminEmail, action, target, details, createdAt }]` |
| `GET /api/admin/broadcasts` | | `{ broadcasts: [{ id, kind, titleVi, bodyVi, titleEn, bodyEn, imageUrl, action, audience, sendAt, expiresAt, status, recipients, reads, created, createdBy, … }] }` (100 mới nhất) |
| `POST /api/admin/broadcasts` | `{ kind, titleVi, bodyVi, titleEn?, bodyEn?, imageUrl?, action?, audience?, sendAt?, expiresAt? }` | 201 tin vừa tạo; không ai khớp đối tượng → 400 |
| `POST /api/admin/broadcasts/audience-count` | `{ audience }` | `{ count }` |
| `POST /api/admin/broadcasts/test` | như tạo tin | gửi bản thử cho chính người thao tác → `{ email }`; email chưa có tài khoản → 404 |
| `POST /api/admin/broadcasts/{id}/cancel` | | thu hồi (tin biến khỏi mọi hộp thư); đã thu hồi → 409 |

### Thông báo (`src/account/notify.rs`, migration 12)

Hộp thư trong app (chuông 🔔): tin cá nhân (`notifications`, tạo bằng `notify::emit` có `dedupe_key`, giữ 90 ngày)
gộp với tin quản trị gửi từ CMS (`broadcasts`, một bản cho mọi người; đối tượng — gói `free`/`trial`/`pro`, danh sách
email — xét lúc đọc). Loại tin quản trị: `news` · `update` · `maintenance` · `promo`; hẹn giờ bằng `sendAt`, mặc định
hiện 30 ngày (tối đa 1 năm). Tiêu đề / nội dung tiếng Việt bắt buộc, tiếng Anh tuỳ chọn (app gửi `?lang=`).

| | | |
|---|---|---|
| `GET /api/notifications?lang=&before=&limit=` | | `{ items: [{ id, kind, title, body, action?, imageUrl?, created, read }], unread, more }` |
| `POST /api/notifications/read` | `{ ids?: string[], all?: bool }` (≤ 200 mã) | `{ unread }` |
| `DELETE /api/notifications/{id}` | | 204 — ẩn khỏi hộp thư của mình |
| `GET /api/me/notification-prefs` | | `{ prefs: { practice: { days, time } \| null, streak: { on, time } }, updated }` (`updated` 0 = mặc định) |
| `PUT /api/me/notification-prefs` | `{ practice, streak }` (`days` 0 = CN … 6 = T7, giờ `HH:MM` của máy) | `{ prefs, updated }` |

`action`: `{ kind: 'url', url: 'https://…' }` · `{ kind: 'upgrade', promoCode? }` · `{ kind: 'course'|'lesson'|'song'|'class', id }` ·
`{ kind: 'classes' }` · `{ kind: 'settings' }`.

Cài đặt nhắc (migration 13): lịch luyện tập + nhắc giữ chuỗi của tài khoản, app tự hẹn giờ (máy chủ chỉ lưu để đồng bộ
giữa các máy). Lưu tiến độ (`PUT /api/progress`) mà chuỗi ngày kết thúc hôm nay chạm 7 / 30 / 100 / 365 → tin cá nhân
`streak_milestone` (mỗi chuỗi một lần mỗi mốc).

Tin sự kiện (`src/account/events.rs`, nội dung vi + en): lớp học — bài giao mới (email theo cài đặt `emailClasses`),
bài sắp tới hạn (≤ 24 giờ, chưa xong), bị cho rời lớp, lớp lưu trữ / bị xoá, học trò mới vào lớp (giáo viên); lịch học
— lịch mới / đổi / nghỉ một buổi / bỏ lịch (email theo `emailClasses`), sắp tới giờ học (≤ 60 phút, cả giáo viên);
tài khoản — Pro / dùng thử còn ≤ 3 ngày (email), còn 1 ngày, vừa hết (email), thanh toán xong, hoàn tiền (email),
được cấp Pro; bảo mật — đăng nhập trên máy mới (`x-device-id` chưa có phiên trong khi tài khoản đang đăng nhập ở máy
khác; email), đổi / đặt lại mật khẩu (email); sáng tác — được mời sửa chung, link chia sẻ bị gỡ (email).
Email: tin có cờ email ghi `email_state = 'pending'`; tác vụ mỗi phút (`notify::run_jobs`, cũng nhắc buổi học / bài sắp
hạn / gói sắp hết) gửi bằng mẫu `mail_templates::notice` → `sent` / `failed`; chưa cấu hình Resend / SMTP → `skipped`.

### Lịch học (`src/account/schedule.rs`, migration 14)

| | | |
|---|---|---|
| `GET /api/classes/{id}/sessions` | | `{ sessions: [{ id, startsAt, durationMin, title, note, weekly, until, skipped }] }` (giáo viên / học trò) |
| `POST /api/classes/{id}/sessions` | `{ startsAt, durationMin, title?, note?, weekly?, until? }` | 201 lịch (chỉ giáo viên; 10 – 480 phút; `until` ≤ 1 năm; tối đa 50 lịch / lớp) |
| `PUT /api/classes/{id}/sessions/{sid}` | như trên | lịch (đổi giờ / lặp → bỏ danh sách buổi nghỉ cũ) |
| `DELETE /api/classes/{id}/sessions/{sid}?at=` | | 204 — có `at`: nghỉ buổi đó; không: bỏ cả lịch |
| `GET /api/me/schedule?from=&to=` | | `{ occurrences: [{ classId, className, sessionId, startsAt, durationMin, title, note, role }] }` (mặc định 14 ngày, tối đa 62) |

Chưa có đẩy (push) — xem "Kế hoạch: thông báo" trong PLAN.md.

Giới hạn: bài ≤ 5 MB (nén gzip trong DB), 500 bài / người, 64 bè, 20 người mời / bài, 50 link / bài; lịch sử giữ 100
bản mới nhất / bài và ≤ 32 MB / bài (mỗi lần PUT là một bản đầy đủ). Giới hạn tần suất (token bucket trong RAM) theo
IP cho mọi request, theo tài khoản cho request đã đăng nhập, riêng xin mã email và mời sửa chung thì theo IP, theo
tài khoản và theo địa chỉ email (hai đường này gửi thư bằng SMTP của người vận hành).
Test: `cargo test -p piem-server` (DB tạm, chế độ dev, JWKS tự sinh cho Google).

### Lớp học (`src/account/classes.rs`, migration 8)

Giáo viên mở lớp, học trò vào lớp bằng mã 6 ký tự (chữ hoa + số, bỏ `0 O 1 I`; gõ chữ thường / có gạch nối vẫn nhận),
giáo viên giao bài (`target` = id bài học như `solo.rhythm-quarter` hoặc id bước như `song:twinkle~block`,
`finger-five-right`; ≤ 120 ký tự `[A-Za-z0-9._:~#-]`) và xem **tóm tắt** tiến độ của học trò — không bao giờ thấy tài
liệu `/api/progress` gốc, tên học trò = tên hiển thị hoặc phần trước `@` của email.

| | Body | Trả về |
|---|---|---|
| `POST /api/classes` | `{ name }` (≤ 80 ký tự) | 201 `ClassInfo`; Free (khi áp gói) → 403 `code: "pro_required"`; đã có 10 lớp đang mở → 409 |
| `GET /api/classes` | | `{ teaching: ClassInfo[], joined: JoinedClass[] }` (lớp đang mở trước) |
| `PATCH /api/classes/{id}` | `{ name?, archived? }` | `ClassInfo` (mở lại khi đã có 10 lớp đang mở → 409) |
| `DELETE /api/classes/{id}` | | 204 (xoá cả học trò, bài giao) |
| `POST /api/classes/{id}/code` | | `ClassInfo` với mã mới (mã cũ hết dùng được) |
| `POST /api/classes/join` | `{ code }` | `JoinedClass` (vào lại không sao); mã sai / lớp đã lưu trữ → 404; tự vào lớp mình → 400; đủ 60 học trò → 409 |
| `DELETE /api/classes/{id}/membership` | | 204 (học trò rời lớp) |
| `GET /api/classes/{id}/members` | | `{ members: [{ userId, name, joined, lastActive, minutes7d, streak, lessonsDone, assignments: { [assignmentId]: { done, best } } }] }` |
| `DELETE /api/classes/{id}/members/{userId}` | | 204 |
| `GET /api/classes/{id}/assignments` | | `{ assignments: Assignment[] }` (mới trước; giáo viên hoặc học trò) |
| `POST /api/classes/{id}/assignments` | `{ target, title?, note?, due? }` | 201 `Assignment` (≤ 200 bài / lớp → 409) |
| `DELETE /api/classes/{id}/assignments/{aid}` | | 204 |
| `GET /api/me/assignments` | | `{ assignments: [Assignment & { classId, className }] }` — các lớp đang mở mình đã vào, mới trước |

`ClassInfo = { id, name, code, created, archived, members }`, `JoinedClass = { id, name, teacher: { name }, joined,
archived }`, `Assignment = { id, target, title, note, due, created }` (`title` / `note` / `due` có thể null, thời gian là
ms). Chỉ giáo viên đổi / xoá lớp, đổi mã, mời học trò ra, giao / xoá bài, xem tiến độ (học trò làm → 403); người không ở
trong lớp → 404. Chỉ **mở lớp** cần Pro / dùng thử; hết Pro lớp cũ vẫn dùng được; vào lớp mở cho mọi gói (thử mã: 20
lần / 30 giây / tài khoản). Tóm tắt (giờ VN): `lastActive` = ngày gần nhất có tập (`YYYY-MM-DD` hoặc null), `minutes7d`
= phút tập 7 ngày gần nhất kể cả hôm nay, `streak` = chuỗi ngày ≥ 10 phút hoặc xong buổi tập (tính từ hôm nay, hôm nay
chưa đạt thì từ hôm qua), `lessonsDone` = số bài học đã xong; bài giao `done` khi `lessons[target]` có hoặc
`best[target].accuracy ≥ 0.8`, `best` = độ chính xác tốt nhất hoặc null. Xoá tài khoản xoá lớp mình dạy và tư cách
học trò; `GET /api/me/export` có thêm `classes: { teaching, joined }` (mỗi lớp kèm `assignments`).

## Giấy phép (AGPL)

Audiveris được phát hành theo **AGPL-3.0** và chạy ở đây như một chương trình riêng (tiến trình con),
không liên kết vào mã PiEm. Nếu triển khai server này **công khai**, phải cho người dùng truy cập được mã
nguồn của đúng phiên bản Audiveris đang chạy (kể cả nếu có sửa đổi), ví dụ đặt liên kết tới
<https://github.com/Audiveris/audiveris> (tag tương ứng, vd `5.11.0`) trên trang web.
