# piem-server — server OMR cho bản web

Nhận PDF/ảnh bản nhạc, chạy [Audiveris](https://github.com/Audiveris/audiveris) (crate `omr`), trả MusicXML (`.mxl`).

```sh
npm run server                     # = cargo run -p piem-server --release, nghe 127.0.0.1:8787
npm run dev                        # Vite proxy /api → 127.0.0.1:8787
```

Cần cài Audiveris 5.x (hoặc đặt `AUDIVERIS` trỏ tới file chạy).

| Biến môi trường | Mặc định | |
|---|---|---|
| `PIEM_OMR_ADDR` | `127.0.0.1:8787` | địa chỉ nghe |
| `PIEM_OMR_CACHE` | `<temp>/piem-omr-cache` | cache `.mxl`, khoá sha256(phiên bản Audiveris + nội dung file) |
| `PIEM_OMR_WORK` | `<temp>/piem-omr-server` | thư mục tạm (xoá sau mỗi job và khi khởi động) |
| `PIEM_OMR_TTL_MIN` | `15` | job đã xong bị xoá sau N phút |

## API

| | | |
|---|---|---|
| `POST /api/omr` | multipart, trường `file` (PDF/PNG/JPEG/TIFF, ≤ 30 MB) | `202 { jobId }` |
| `GET /api/omr/{id}` | | `{ stage, message, fraction?, elapsed, name, cached?, error? }` |
| `GET /api/omr/{id}/result` | | byte `.mxl` (`application/vnd.recordare.musicxml`), header `X-Omr-Cached`, `X-Omr-Name`; `409` nếu chưa xong |
| `DELETE /api/omr/{id}` | huỷ, giết Audiveris nếu đang chạy | `204` |
| `GET /api/omr/health` | | `{ ok, reason?, engine?, queued, running }` |

Chỉ chạy một Audiveris một lúc (hàng đợi FIFO, tối đa 20 job chờ). Lỗi trả `{ error }` (tiếng Việt).

## Giấy phép (AGPL)

Audiveris được phát hành theo **AGPL-3.0** và chạy ở đây như một chương trình riêng (tiến trình con),
không liên kết vào mã PiEm. Nếu triển khai server này **công khai**, phải cho người dùng truy cập được mã
nguồn của đúng phiên bản Audiveris đang chạy (kể cả nếu có sửa đổi), ví dụ đặt liên kết tới
<https://github.com/Audiveris/audiveris> (tag tương ứng, vd `5.11.0`) trên trang web.
