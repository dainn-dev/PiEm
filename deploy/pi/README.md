# PiEm web trên máy chủ nhà (Docker + Cloudflare Tunnel)

Bản web (`web/dist`) chạy trong nginx; Cloudflare Tunnel đưa ra Internet mà không cần mở cổng router.
Không cần quyền root: chỉ cần user trên máy chủ thuộc nhóm `docker` và có chứng chỉ `cloudflared tunnel login`
(`~/.cloudflared/cert.pem`) cho zone của tên miền.

```
<thư mục triển khai, mặc định ~/piem-web>
├── compose.yml        ← deploy/pi/compose.yml (script chép mỗi lần triển khai)
├── nginx.conf         ← deploy/pi/nginx.conf
├── html/              ← web/dist
├── cloudflared.yml    ← tạo một lần (bên dưới), không nằm trong repo
├── tunnel.json        ← thông tin xác thực tunnel (bí mật, chmod 400), không nằm trong repo
└── .env               ← (tuỳ chọn) cấu hình server tài khoản, từ deploy/pi/.env.example (bí mật, chmod 600)
```

## Lập tunnel (một lần)

Trên máy chủ, thay `piano.example.com` bằng tên miền của bạn:

```sh
mkdir -p ~/piem-web && cd ~/piem-web
cloudflared tunnel create piem
ID=$(cloudflared tunnel list | awk '$2=="piem"{print $1}')
install -m 400 ~/.cloudflared/$ID.json tunnel.json
cat > cloudflared.yml <<EOF
tunnel: $ID
credentials-file: /etc/cloudflared/tunnel.json
ingress:
  - hostname: piano.example.com
    service: http://web:80
  - service: http_status:404
EOF
cloudflared tunnel route dns piem piano.example.com   # tạo CNAME trỏ vào tunnel
```

Container `tunnel` chạy với uid/gid 1000 để đọc được `tunnel.json`; user khác thì đặt `PIEM_UID` / `PIEM_GID`
khi chạy `docker compose`.

## Triển khai / cập nhật

Từ máy dev (cần ssh không hỏi mật khẩu tới máy chủ):

```sh
PIEM_DEPLOY_SSH=user@host [PIEM_DEPLOY_KEY=~/.ssh/khoa] node scripts/deploy-web.mjs [--skip-build]
```

Script build web, gửi `web/dist` sang, đổi thư mục `html`, tạo lại container nginx rồi kiểm tra
`http://127.0.0.1:8090/version.json` trên máy chủ khớp bản vừa build. App đang mở sẽ tự báo có bản web mới
(so `version.json`).

## Ghi chú

- nginx chỉ nghe `127.0.0.1:8090` trên máy chủ; Internet đi qua tunnel trong mạng nội bộ của compose.
- `/api/*` được nginx chuyển tới service `server` (bên dưới). Chưa bật server (hoặc server đang khởi động lại) →
  nginx trả 503 JSON `{ error }`, app vẫn chạy offline: mở MIDI / MusicXML, bài lưu trên máy.
- Cache: `index.html` và `version.json` luôn hỏi lại; `/assets/*` (tên có mã băm) cache 1 năm.
- Gỡ: `docker compose down` trong thư mục triển khai, `cloudflared tunnel delete piem` và xoá bản ghi DNS.

## Server tài khoản / đồng bộ / chia sẻ (tuỳ chọn)

Service `server` trong `compose.yml` chạy `apps/server` (piem-server): đăng nhập bằng mã / link qua email và Google,
lưu bài sáng tác (có lịch sử 30 ngày), link chia sẻ `/s/<mã>`, mời sửa, tiến độ học. Dữ liệu là một file SQLite trong
volume `piem-data` (`/data/piem.db` trong container). Service chỉ chạy khi bật profile `server`.

1. Build image (từ gốc repo; trên Pi mất khá lâu — có thể build trên máy khác rồi chuyển sang):

   ```sh
   docker build -f deploy/pi/server.Dockerfile -t piem-server:latest .
   # hoặc từ máy x86: build cho arm64 rồi gửi qua ssh
   docker buildx build --platform linux/arm64 -f deploy/pi/server.Dockerfile -t piem-server:latest --load .
   docker save piem-server:latest | gzip | ssh user@host 'gunzip | docker load'
   ```

   Pi ít RAM: thêm `--build-arg LTO=thin` (hoặc `false`).

2. Trong thư mục triển khai: `cp .env.example .env` (chép `deploy/pi/.env.example` sang), sửa `PIEM_PUBLIC_URL`,
   SMTP, `PIEM_GOOGLE_CLIENT_ID`; `chmod 600 .env`. Dòng `COMPOSE_PROFILES=server` bật service.

3. `docker compose up -d server` rồi kiểm tra:

   ```sh
   curl -s http://127.0.0.1:8090/api/auth/config   # { googleClientId, emailDelivery: "smtp", dev: false }
   docker compose logs -f server
   ```

`scripts/deploy-web.mjs` chỉ tạo lại container nginx, không đụng tới `server` / volume dữ liệu. Cập nhật server: build
image mới rồi `docker compose up -d server` (migration DB chạy khi khởi động).

- **Sao lưu** (nên chạy hằng ngày bằng cron, chép ra ngoài máy):
  `docker compose exec -T server sh -c 'cat /data/piem.db' > piem-$(date +%F).db` chỉ an toàn khi không ghi dở;
  cách chắc chắn: `docker compose stop server`, chép file từ volume (`docker run --rm -v piem-web_piem-data:/d -v $PWD:/o
  debian:trixie-slim cp /d/piem.db /o/`), `docker compose start server`.
- Giới hạn tần suất theo IP dựa trên header `X-Real-IP` do nginx đặt. nginx chỉ nhận `CF-Connecting-IP` (qua
  `real_ip_module`, xem `nginx.conf`) khi request đến từ mạng nội bộ của compose / loopback, nên khách ngoài Internet
  không giả được IP. Không mở cổng 8787 của server ra ngoài; cổng 8090 của nginx cũng chỉ mở cho `127.0.0.1` (ai vào
  được loopback / mạng bridge của compose vẫn đặt được `CF-Connecting-IP`).
- Image cơ sở từ `server.Dockerfile` không kèm Audiveris: `/api/omr/health` báo `ok: false`, `POST /api/omr` trả 503;
  nhận dạng PDF vẫn dùng bản desktop. Trên Pi ARM64 có thể bật OMR bằng image mở rộng:
  ```sh
  docker build --progress=plain --build-arg AUDIVERIS_VERSION=5.11.0 \
    -f deploy/pi/server-omr.Dockerfile -t piem-server:omr .
  docker tag piem-server:omr piem-server:latest
  docker compose up -d --force-recreate server
  ```
  Image này tự build Audiveris từ tag chính thức, kèm OpenJDK 25, GTK và dữ liệu OCR tiếng Anh; kiểm tra bằng
  `GET /api/omr/health` (phải có `engine: "Audiveris 5.11.0 (server)"`).
- **AI soát bản nhận dạng PDF** (`apps/server/src/ai.rs`, nút "AI xem ô" trong màn hình kiểm tra; chỉ Pro / dùng thử):
  đặt trong `.env` (service đọc qua `env_file`) — `ANTHROPIC_API_KEY` hoặc `ANTHROPIC_AUTH_TOKEN` (gửi `Authorization: Bearer`, hợp với proxy; thiếu cả hai → tính năng
  tắt, app ẩn nút),
  `ANTHROPIC_BASE_URL` (mặc định `https://api.anthropic.com`), `PIEM_AI_MODEL` (mặc định `claude-opus-5-5`),
  `PIEM_AI_MONTHLY` (số ô mỗi tháng cho Pro, mặc định 300). Khoá chỉ nằm trên máy chủ, không bao giờ trong app.
  Kiểm tra: `curl -s http://127.0.0.1:8090/api/ai/health` → `{ "ok": true, "model": "…" }`; log khi khởi động có dòng
  `AI: <mô hình> qua <base url>`. Nên đặt giới hạn chi tiêu cho workspace trong Anthropic Console.
- `PIEM_DEV=1` trả mã đăng nhập trong phản hồi — chỉ dùng khi thử nghiệm, không bao giờ khi chạy công khai.

## Thống kê ẩn danh — Umami (tuỳ chọn)

Đo kênh marketing (utm_*) và phễu: xem trang → `download` → `signup` / `login` → `checkout_start` → `purchase`; trong
app: `app_open`, `upgrade_view`, `lesson_complete`. Mã gửi: `web/src/analytics.ts` — không cookie, không email / tên /
mã tài khoản; tôn trọng Do Not Track / GPC; người dùng app tắt ở Cài đặt → Thông tin.

1. `.env` trên máy chủ: `UMAMI_DB_PASSWORD`, `UMAMI_APP_SECRET` (`openssl rand -hex 32`), thêm `analytics` vào
   `COMPOSE_PROFILES`, rồi `docker compose up -d analytics` (lần đầu kéo image arm64 ~300 MB, tự tạo bảng).
2. Mở bảng điều khiển: `ssh -L 3000:127.0.0.1:3000 <máy chủ>` → http://localhost:3000, đăng nhập `admin` / `umami`
   và **đổi mật khẩu ngay**. (Muốn mở qua Internet: thêm tên miền con, vd. `piem-stats.<tên miền>` → `http://analytics:3000`
   trong `cloudflared.yml`, nên đặt sau Cloudflare Access.)
3. Settings → Websites → Add: tên `PiEm`, domain `piano.dainn.online` → chép **Website ID**.
4. Build web / app với `VITE_UMAMI_WEBSITE_ID=<id>` (ghi vào `web/.env.production` để mọi lần build đều có — ID không
   phải bí mật), deploy lại web và phát hành app. Bản build không có biến này không gửi gì.
5. Kiểm tra: mở landing với `?utm_source=test`, xem Realtime trong Umami. Không chạy Umami thì nginx trả 204 cho
   `/stats/api/send`, trang không báo lỗi.
6. Ghim phiên bản image sau lần đầu: `UMAMI_IMAGE=ghcr.io/umami-software/umami:<bản đang chạy>`.

**Trước khi bật** (cập nhật chính sách — `legal/privacy.*.md` hiện ghi "không đo lường / phân tích mặc định"):
sửa mục 1 thành *"Thống kê sử dụng ẩn danh, tự vận hành (Umami trên máy chủ PiEm): không cookie, không gắn với tài
khoản; tắt trong Cài đặt → Thông tin hoặc bật Do Not Track trên trình duyệt"*, thêm một dòng vào bảng mục 3 (sự kiện
sử dụng, giữ 12 tháng — đặt Data retention trong Umami), đổi ngày cập nhật và báo trong app trước khi có hiệu lực
(mục 8 của chính sách).

## Nội dung học + CMS Strapi/PostgreSQL (tuỳ chọn)

Khoá học, bài học, bài hát được soạn trong **Strapi** (service `cms`) và lưu trong PostgreSQL riêng (`cms-db`). Sau khi
biên tập viên xuất bản, lệnh `cms.mjs release` kiểm tra bằng chính code của app rồi gửi bản phát hành tới `piem-server`.
App không gọi Strapi trực tiếp; bài nháp hoặc bài sai không bao giờ tới người học.

```
giáo viên / biên tập viên ──soạn──► Strapi (cms) ──► PostgreSQL (cms-db)
                                       │  node scripts/cms.mjs release
                                       ▼  kéo bài "Đã xuất bản" → kiểm tra → content/ → bản phát hành
                                   server: PUT /api/content/publish ──► /data/content/release.json
                                       │
app ◄── GET /api/content/catalog · GET /api/content/packs/{id} (gói Pro: cần quyền) ────────────────┘
```

1. Build image CMS trên máy dev (không build trên Pi ít RAM):

   ```sh
   docker build -t piem-cms:latest cms/strapi
   # hoặc build arm64 trên máy x86 rồi chuyển qua SSH
   docker buildx build --platform linux/arm64 -t piem-cms:latest --load cms/strapi
   docker save piem-cms:latest | gzip | ssh user@host 'gunzip | docker load'
   ```

2. `.env`: đặt `COMPOSE_PROFILES=server,cms`, `CMS_DATABASE_PASSWORD`, toàn bộ secret Strapi (`APP_KEYS`,
   `API_TOKEN_SALT`, `ADMIN_JWT_SECRET`, `JWT_SECRET`, `TRANSFER_TOKEN_SALT`, `ENCRYPTION_KEY`), tài khoản admin đầu tiên,
   `CMS_PUBLIC_URL` và `PIEM_CONTENT_TOKEN` (xem `.env.example`). Sau đó:

   ```sh
   docker compose up -d cms-db cms server
   docker compose logs -f cms
   ```

3. Đưa CMS ra Internet qua Cloudflare Tunnel (thêm trước dòng `http_status:404`):

   ```yaml
     - hostname: cms.piano.example.com
       service: http://cms:1337
   ```

   Sau đó `cloudflared tunnel route dns piem cms.piano.example.com`, restart tunnel. Nên bật Cloudflare Access cho
   `cms.*` để chỉ email giáo viên / biên tập viên được vào trang đăng nhập.

4. Lần đầu, trên máy có repo: chép `.env.cms.example` thành `.env.cms`, điền URL và email / password Super Admin:

   ```sh
   node scripts/cms.mjs cms:setup   # vai trò, quyền, nhãn tiếng Việt; in STRAPI_TOKEN lần đầu
   # điền token vừa in vào .env.cms rồi:
   node scripts/cms.mjs cms:seed    # nạp content/ hiện có vào Strapi
   node scripts/cms.mjs publish     # phát hành lần đầu tới piem-server
   ```

5. Strapi → Settings → Administration panel → Users: mời tài khoản, gán **PiEm · Giáo viên** (chỉ sửa bài của mình,
   đặt `Trạng thái soạn = cho_duyet`, không tự xuất bản) hoặc **PiEm · Biên tập** (duyệt, xuất bản, sửa mọi bài).
6. Phát hành thường ngày: `node scripts/cms.mjs release`. Có lỗi (thiếu phách, hợp âm sai, mã bài tập không tồn tại…)
   thì dừng và server giữ bản cũ. Commit `content/` + `web/src/content/bundled.json` để bản app sau đóng sẵn nội dung
   miễn phí mới.
7. **Phát hành tự động khi bấm Xuất bản** (tuỳ chọn, service `cms-release`): biên tập viên bấm Xuất bản / Gỡ xuất bản
   (bài học, bài hát, chương, khoá, chiến dịch, mã khuyến mãi) trong Strapi → webhook → sau 20 giây yên (gom nhiều lần
   bấm) service chạy `cms.mjs release` và đẩy lên server. Chiến dịch và mã khuyến mãi chỉ quản lý trong Strapi; mã
   khuyến mãi chỉ đi qua `release` (không nằm trong `content/`), nên `publish` chạy tay không đụng tới mã.
   Chỉ đẩy lên máy chủ: `content/` trong repo vẫn cập nhật bằng `cms:pull` chạy tay (bước 6) khi cần đóng vào app.

   ```sh
   docker build -f deploy/pi/cms-release.Dockerfile -t piem-cms-release:latest .   # từ gốc repo
   # .env (trên Pi): CMS_RELEASE_HOOK_SECRET=<openssl rand -hex 24>, STRAPI_TOKEN=<token cms:setup in ra>
   docker compose up -d cms-release
   # đăng ký webhook (trên máy có repo, .env.cms có thêm hai dòng dưới; chạy lại được):
   #   CMS_RELEASE_HOOK_URL=http://cms-release:8790/hook
   #   CMS_RELEASE_HOOK_SECRET=<như trên>
   node scripts/cms.mjs cms:setup
   docker compose logs -f cms-release   # xem lượt phát hành; lỗi kiểm tra in ra đây, server giữ bản cũ
   ```

8. **Trang "PiEm · Quản trị" trong Strapi** (menu trái): tổng quan (người dùng, Pro, doanh thu), tìm người dùng + cấp /
   thu Pro, báo cáo vi phạm (Không vi phạm / Gỡ link), nhật ký. Đặt `PIEM_ADMIN_TOKEN` trong `.env` (dùng chung cho
   `server` và `cms`), build lại image `piem-cms` (plugin nằm trong `cms/strapi/src/plugins/piem-admin`), chạy lại
   `cms:setup` để vai trò **PiEm · Biên tập** được xem + kiểm duyệt. Cấp / thu Pro mặc định chỉ Super Admin — bật thêm cho
   vai trò khác ở Settings → Roles → Plugins → piem-admin.

   Phát hành ngay không chờ: `docker compose exec cms-release node -e "fetch('http://127.0.0.1:8790/release',{method:'POST',headers:{'x-piem-hook':process.env.CMS_RELEASE_HOOK_SECRET}}).then(r=>console.log(r.status))"`.

- Gói Pro: `PIEM_CONTENT_OPEN=1` (bản xem trước) phát cho mọi người; `0` chỉ phát cho tài khoản dùng thử / Pro.
- Cấp Pro thủ công: `docker compose exec server piem-server grant <email> pro [số ngày]`; thu hồi: `… free`.
- Sao lưu CMS: volume PostgreSQL `cms-postgres` (dùng `pg_dump`), volume `cms-uploads`; `content/` cũng là bản sao của
  nội dung đã xuất bản và có thể nạp lại bằng `cms:seed`.
