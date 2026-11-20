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
└── tunnel.json        ← thông tin xác thực tunnel (bí mật, chmod 400), không nằm trong repo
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
- `/api/*` trả 503 kèm thông báo: bản web này không kèm server nhận dạng PDF (`apps/server` cần Java + Audiveris).
  Mở MIDI / MusicXML vẫn chạy đầy đủ; nhận dạng PDF dùng bản desktop.
- Cache: `index.html` và `version.json` luôn hỏi lại; `/assets/*` (tên có mã băm) cache 1 năm.
- Gỡ: `docker compose down` trong thư mục triển khai, `cloudflared tunnel delete piem` và xoá bản ghi DNS.
