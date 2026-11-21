# PiEm

Piano simulator 3D: Three.js + Rust (Tauri 2 cho desktop, WASM cho logic). Kế hoạch và quyết định thiết kế: [PLAN.md](PLAN.md).

## Cần cài

- Node 20+ và npm
- Rust (rustup) + target `wasm32-unknown-unknown`
- Visual Studio Build Tools (gói C++) — bắt buộc cho Rust/Tauri trên Windows
- Blender 5.3 — chỉ khi cần dựng lại mô hình
- Audiveris — chỉ khi thử OMR

## Lệnh

```sh
npm install                 # cài cho cả root và web/
npm run dev                 # bản web: build WASM rồi chạy Vite ở http://localhost:5173
npm run desktop             # bản desktop (Tauri), tự chạy Vite
npm run model               # dựng lại assets/models/piano.glb bằng Blender headless
node scripts/fetch-samples.mjs                              # tải lại âm mẫu Salamander vào assets/samples/
cargo run -p piano-core --example make_demo                 # tạo lại assets/songs/demo.mid
cargo test --workspace      # test Rust
cargo run -p omr --bin omr-spike --release -- <thư-mục-pdf>   # thử Audiveris trên nhiều PDF
```

Chơi thử: bấm chuột vào phím, hoặc gõ `A W S E D F T G Y H U J K` (Z/X đổi octave).

Cài đặt: nút ⚙ góc trên phải mở bảng trượt từ bên phải gồm ngôn ngữ (Tiếng Việt / English), camera & bàn tay, tên nốt, bản nhạc, đàn MIDI, micro, âm thanh (bù độ trễ tiếng/hình) và danh sách phím tắt; Esc hoặc bấm ra ngoài để đóng.

Học (nút 🎓 ở thanh dưới): tab **Hôm nay** (buổi tập ~10 phút app tự lập, chuỗi ngày, mục tiêu phút), **Lộ trình**
(7 chương, sao 80 / 90 / 97 %, đạt thì mở bài sau) và **Tự chọn** (tìm phím, luyện ngón, đọc nốt, tiết tấu, hợp âm & quãng,
chuỗi & gam, luyện tai — luyện hoặc thử thách 60 giây · 3 mạng; bài hát học theo bước Nghe → Chờ phím → 60 % → đúng tốc độ).
Mã nguồn: `web/src/learn/`. Tiến độ lưu trong `localStorage`, xuất / nhập ở Cài đặt → Tiến độ học.

Đa ngôn ngữ: chuỗi giao diện viết bằng tiếng Việt và bọc trong `t('…')` (`web/src/i18n`); câu tiếng Việt chính là khoá, bản dịch tiếng Anh nằm ở `web/src/i18n/en.ts` — thiếu bản dịch là lỗi typecheck. Lần đầu mở app chọn ngôn ngữ theo trình duyệt / hệ điều hành.

Luyện với đàn điện: cắm đàn qua USB, bấm nút trạng thái đàn ở thanh luyện tập (mở Cài đặt → Đàn MIDI) để chọn thiết bị, chọn chế độ **Luyện tập** hoặc **Chờ phím** (phím `M`) và tay muốn luyện. Kiểm tra đàn có gửi tín hiệu không: `cargo run -p piem-desktop --example midi_ports -- monitor "<id>"`.

Luyện với đàn cơ / đàn không cắm dây: Cài đặt → **Nghe qua micro** → bật, chọn micro, xem đồng hồ mức âm; nốt nghe được đi cùng đường chấm điểm / Chờ phím như đàn MIDI. Đặt máy gần đàn, phòng yên tĩnh, nên đeo tai nghe để tiếng app (tay còn lại, gõ nhịp) không lọt vào micro. App tự đo độ lệch chuẩn của đàn (A4 = …, nút *Đo lại*). Chính xác nhất ở chế độ Chờ phím / Luyện tập (biết trước nốt cần nghe); nốt rất trầm (A0–C1) và nốt lặp rất nhanh còn kém. Đàn có USB vẫn nên cắm dây.

Phát bài: nút **Mở bài** (hoặc kéo thả) nhận MIDI, MusicXML (.mxl/.musicxml) và PDF/ảnh bản nhạc (nhận dạng bằng Audiveris, xong sẽ có màn hình kiểm tra). Phím `N` bật/tắt panel bản nhạc có con trỏ chạy theo bài (bài MIDI được dựng khuông tự động). Nút trên đầu panel xoay vòng 3 cách hiện: **1 dòng** (mặc định: dải khuông trượt ngang, con trỏ đứng ~30% bề ngang), **Lật trang** (2 dòng; chơi tới dòng dưới thì dòng trên đổi sang dòng kế tiếp, luôn đọc trước được một dòng) và **Cuộn dọc** (nhiều dòng). Kéo thanh tiêu đề để di chuyển panel, kéo cạnh trái/phải/dưới hoặc góc dưới để đổi cỡ (Lật trang: chỉ bề ngang); vị trí được nhớ, nút ⟲ hoặc nhấp đúp tiêu đề để về mặc định. Lăn chuột hoặc kéo bản nhạc để đọc trước: panel ngừng tự cuộn và hiện nút "Về con trỏ"; đang phát mà 5 s không cuộn thì tự theo lại. Phím `B` bật/tắt bàn tay ảo; ngón tay lấy từ bản nhạc hoặc thuật toán gán ngón. Nút **Gõ nhịp** (máy đếm nhịp): *Theo bài* gõ theo số chỉ nhịp và tempo của bài khi đang phát (khớp tốc độ, lặp A–B), *Tự do* gõ theo BPM (− / +, gõ tay, 2/4 · 3/4 · 4/4 · 6/8); tuỳ chọn *Đếm vào* gõ một ô nhịp trước khi bài bắt đầu. Bản web cần chạy thêm server OMR: `npm run server`. Phím tắt: `Space` phát/dừng, `←`/`→` tua 5 s, `Home` về đầu, `[` `]` đặt điểm A/B, `\` bỏ lặp, `-`/`=` tốc độ ±5%, `1`/`2` tắt tiếng tay trái/phải. Tay phải sáng xanh dương, tay trái màu cam, phím người chơi bấm màu xanh lá.

## Phát hành

Khoá ký nằm ngoài repo, trong `~/.tauri/`: `piem-updater.key` (bản cập nhật desktop) và `piem-android.jks` (APK). Mật khẩu lưu mã hoá bằng Windows DPAPI (`*.pass`, chỉ tài khoản Windows này giải được). **Sao lưu** 2 file khoá + mật khẩu (`node scripts/secrets.mjs show`) vào trình quản lý mật khẩu / USB mã hoá: mất khoá cập nhật thì các bản đã cài không nhận bản mới được; mất keystore Android thì không cập nhật được APK đã cài.

**Desktop (GitHub Releases, repo public chỉ chứa bản phát hành):**

```sh
gh auth login                                   # một lần
node scripts/release.mjs setup-github           # một lần: tạo <tài-khoản>/piem-releases, đặt endpoint updater
node scripts/release.mjs --version 0.3.0 --notes "Có gì mới…" --publish
```

Build bộ cài NSIS có ký → `release/<version>/` (bộ cài, `.sig`, `latest.json`) → GitHub Release `v<version>`. App đã cài tự thấy bản mới qua `https://github.com/<repo>/releases/latest/download/latest.json` (Cài đặt → Thông tin & cập nhật; tải, kiểm chữ ký, xác nhận rồi cài). Thử cục bộ: `PIEM_UPDATE_ENDPOINT=http://127.0.0.1:8790/latest.json` (bản debug), thêm `PIEM_UPDATE_DRY_RUN=1` để không cài thật. Bản web tự so `version.json` sau mỗi lần build.

**macOS (universal: Apple Silicon + Intel):** build trên GitHub Actions (máy Windows không build được bản macOS), ký gói cập nhật trên máy dev — không có khoá nào trên GitHub.

```sh
gh workflow run macos.yml                 # hoặc tự chạy khi đẩy tag v*; artifact: .dmg + .app.tar.gz
node scripts/release-macos.mjs            # tải artifact của HEAD, ký .app.tar.gz, thêm darwin vào latest.json, tải lên Release
```

App chỉ ký ad-hoc (chưa có Apple Developer ID nên chưa công chứng): lần đầu mở, macOS báo không kiểm tra được nhà phát triển → **System Settings → Privacy & Security → Open Anyway** (hoặc `xattr -dr com.apple.quarantine /Applications/PiEm.app`). Cập nhật tự động trong app vẫn kiểm chữ ký minisign như bản Windows.

**Android:**

```sh
node scripts/android-release.mjs --install      # APK arm64 ký bằng piem-android.jks → release/android/, cài qua adb
```

Cần Android SDK + NDK (`ANDROID_HOME`), JDK (`JAVA_HOME`) và **Windows Developer Mode** (Tauri tạo symlink thư viện vào project Android). Máy đang có bản ký bằng khoá khác (vd. khoá debug) phải gỡ trước: `adb uninstall dev.piem.desktop`. Nếu chạy `--publish` sau khi build APK cùng phiên bản, APK được đính kèm vào GitHub Release.

Bản Android: chơi, phát MIDI/MusicXML, bản nhạc, bàn tay, luyện tập bằng chạm hoặc nghe qua micro. Cập nhật trong app (từ 0.4.2): Cài đặt → Thông tin & cập nhật tìm APK trong GitHub Release mới nhất, tải về, kiểm SHA-256 + chữ ký trùng bản đang cài rồi mở trình cài đặt hệ thống (lần đầu Android hỏi quyền cài ứng dụng cho PiEm) — nên mỗi bản phát hành cần kèm APK (`android-release.mjs` trước `release.mjs --publish`). Chưa có: đàn MIDI USB (WebView Android không có Web MIDI), nhận dạng PDF.

**Web (máy chủ nhà, Docker + Cloudflare Tunnel):**

```sh
PIEM_DEPLOY_SSH=user@host node scripts/deploy-web.mjs   # build web → nginx trên máy chủ, kiểm tra version.json
```

Lập tunnel một lần và chi tiết: [deploy/pi/README.md](deploy/pi/README.md). Bản web công khai không kèm server nhận dạng PDF (mở MIDI / MusicXML; PDF dùng bản desktop).

## Cấu trúc

| Thư mục | Nội dung |
|---|---|
| `blender/` | Script bpy dựng mô hình; nguồn gốc duy nhất của `piano.glb` |
| `assets/` | Được Vite phục vụ như thư mục public (`/models/piano.glb`) |
| `crates/piano-core` | Logic thuần Rust dùng chung |
| `crates/piano-wasm` | Bindings WASM cho frontend (sinh ra `web/src/wasm/`) |
| `crates/omr` | Wrapper Audiveris CLI + công cụ `omr-spike` |
| `apps/desktop/src-tauri` | Ứng dụng Tauri |
| `web/` | Frontend Vite + React + Three.js, dùng chung cho desktop và web |

## Lưu ý

- Đừng export GLB từ phiên Blender đang mở qua MCP: Blender 5.3 crash trong exporter glTF khi chạy từ callback timer với scene mới tạo. Dùng `npm run model` (headless). Chạy script qua MCP chỉ dựng scene `PiEm` để xem trước.
- Âm thanh piano: Salamander Grand Piano (CC-BY 3.0, Alexander Holm), 30 mẫu mp3 trong `assets/samples/salamander/`, chạy offline.
