# PiEm — Piano Simulator 3D

Simulator đàn piano 88 phím: đọc bản nhạc PDF/MIDI, phím sáng + bàn tay bấm theo bài, nghe đàn điện qua USB/MIDI để chấm điểm, camera tập trung vào vùng phím đang chơi.

## Quyết định đã chốt

| Hạng mục | Lựa chọn |
|---|---|
| Nền tảng | Desktop (Windows) trước bằng **Tauri 2 (Rust)**; cùng frontend deploy được thành web |
| Render | Three.js (scene viết imperative), React cho UI |
| Mô hình 3D | Dựng procedural bằng script bpy trong `blender/`, chạy qua Blender MCP, export GLB |
| Logic | Crate Rust `piano-core`, biên dịch sang WASM, chạy trong frontend ở cả 2 bản |
| Bản nhạc | **PDF → Audiveris (OMR) → MusicXML**; MIDI load trực tiếp |
| Đàn thật | **Đàn điện USB/MIDI**: `midir` (desktop), Web MIDI (web). Không làm nhận dạng qua mic |
| Bàn tay | Cách điệu, bán trong suốt (shader fresnel), dựa trên WebXR generic hand (MIT) |
| Âm thanh | Web Audio (Tone.js + Salamander Grand Piano, CC-BY); tuỳ chọn MIDI out ra đàn |

## Kiến trúc

```
web/  (Vite + TS + Three.js), dùng chung cho cả 2 bản
 ├─ Scene 3D · Sheet (OSMD) · UI · Web Audio
 ├─ piano-core.wasm   ← logic Rust biên dịch sang WASM
 └─ Platform interface
     ├─ TauriPlatform   → apps/desktop/src-tauri (Rust native)
     │                     · midir: MIDI USB in/out
     │                     · OMR chạy local (Audiveris)
     │                     · file, cache
     └─ BrowserPlatform → trình duyệt
                           · Web MIDI API
                           · server OMR (apps/server: axum + Audiveris)
```

- Đồng hồ chính là `AudioContext.currentTime`; render loop tìm note đang kêu bằng binary search, không dùng `setTimeout` cho hình.
- Logic per-frame chạy trong WASM ở frontend, không gọi IPC mỗi frame. Rust native chỉ làm việc trình duyệt không làm được.

```ts
type NoteEvent = {
  midi: number;               // 21 (A0) .. 108 (C8)
  start: number; end: number; // giây
  velocity: number;
  hand: 'L' | 'R';
  finger: 1 | 2 | 3 | 4 | 5;
  source: 'song' | 'user';
};
```

## Cấu trúc repo

```
PiEm/
├─ Cargo.toml                # Cargo workspace
├─ crates/
│  ├─ piano-core/            # song model, đọc MIDI & MusicXML, tách tay, gán ngón, chấm điểm
│  ├─ piano-wasm/            # bindings wasm-bindgen cho frontend
│  └─ omr/                   # wrapper gọi Audiveris (dùng chung desktop + server)
├─ apps/
│  ├─ desktop/src-tauri/     # Tauri 2
│  └─ server/                # axum: API OMR cho bản web
├─ web/                      # Vite + TS + Three.js
├─ blender/                  # build_piano.py, prepare_hands.py
└─ assets/                   # được Vite phục vụ như public/: models/, samples/
```

## Mô hình đàn (`blender/build_piano.py`)

- Script là nguồn gốc duy nhất; không chỉnh tay trong Blender. Chạy lại script là dựng lại toàn bộ.
- 88 phím A0–C8, kích thước thật: phím trắng 23.5 × 150 mm, phím đen 13.7 × 95 mm, cao hơn 12.5 mm.
- Node tên `key_21` … `key_108` (số MIDI), extras `{midi, black, note}`.
- Origin mỗi phím ở mép sau, đáy phím → Three.js xoay quanh trục X (dương) để phím lún.
- Chỉ dựng phần camera thấy: mặt đỡ phím, nẹp trước, 2 khối gỗ đầu, nỉ đỏ, nắp phím, giá nhạc.

## Lộ trình

| Phase | Nội dung | Kiểm chứng |
|---|---|---|
| **0. Setup + thử OMR** | Workspace Rust/Tauri/Vite; GLB 88 phím; thử Audiveris với PDF thật | Desktop và web đều hiện đàn, bấm phím kêu đúng; biết tỉ lệ OMR đúng |
| **1. Phát MIDI** | Đọc MIDI trong `piano-core`, sampler, phím sáng/lún, điều khiển phát (tempo, loop A–B, tắt 1 tay) | Hình và tiếng khớp suốt bài |
| **2. Camera tập trung** | Tự căn khung theo dải note sắp tới, hysteresis, minimap, góc đặt sẵn | Bài trong 2 octave: camera êm, không cắt note |
| **3. Đàn điện** | midir + Web MIDI, matcher, wait mode, chấm điểm, MIDI out | Chơi theo bài, phím đổi màu đúng/sai |
| **4. PDF thành sheet** | OMR, đọc MusicXML (khuông trên = tay phải), OSMD + con trỏ, màn hình kiểm tra, "Mở bằng MuseScore" | Mở PDF là luyện được ngay |
| **5. Bàn tay** | Tay GLB, shader trong suốt 2 pass, gán ngón (DP), IK | Gam Đô trưởng 2 tay: luồn ngón cái đúng, không xuyên phím |
| **6. Đóng gói** | Bộ cài Windows, auto-update, module OMR tải khi cần, deploy web + server OMR | Cài trên máy sạch chạy được |

## Trạng thái

### Phase 0 — xong phần setup (2026-11-21)

- **Mô hình:** `blender/build_piano.py` dựng 88 phím đúng kích thước, export `assets/models/piano.glb` (779 KB, 30k đỉnh) bằng Blender headless (`npm run model`).
- **Frontend:** load GLB, map đủ 88 phím, bấm chuột/bàn phím máy tính thì phím lún, đổi màu và kêu (Salamander qua CDN).
- **Rust:** `piano-core` (5 test qua) chạy dưới dạng WASM trong frontend; Tauri gọi được lệnh native `app_info`. `npm run dev` (web) và `npm run desktop` đều chạy được.
- **Thử OMR:** Audiveris 5.11 + `omr-spike` chạy được với 2 PDF mẫu của Audiveris:

  | File | Thời gian | Kết quả |
  |---|---|---|
  | Dichterliebe01.pdf | 28 s | Voice + Piano, 27 ô nhịp mỗi part, piano dùng 2 khuông |
  | SchbAvMaSample.pdf | 15 s | Voice 8 ô nhịp nhưng Piano chỉ 6 → **OMR bỏ sót ô nhịp** |

  Rút ra: OMR mất 15–30 s cho mỗi 1–2 trang → cần thanh tiến độ và cache. Phải chọn đúng part Piano (part có 2 khuông) vì bản nhạc thường có thêm part Voice. Lệch số ô nhịp giữa các part là tín hiệu lỗi dễ phát hiện, đưa lên màn hình kiểm tra.

- **Còn lại của Phase 0:** chạy `omr-spike` với 5–10 PDF thật mà người dùng định luyện.

### Phase 1 — xong (2026-11-21)

- **Đọc MIDI** trong `piano-core` (midly): tempo map, SMPTE, pedal CC64, bỏ kênh trống, tách tay theo tên track → cao độ trung bình → tách từng note cho track gộp 2 tay (DP theo nhóm onset). 17 test. Bài mẫu `assets/songs/demo.mid` (Ode to Joy, 2 tay, 38 s).
- **Player** (`web/src/audio/Player.ts`): đồng hồ AudioContext, lên lịch trước 150 ms, bù `outputLatency`, tốc độ 25–150%, lặp A–B liền mạch, tắt tiếng từng tay, giữ tiếng theo pedal. Sampler tự quản lý từng tiếng (không dùng `Tone.Sampler` vì nó nhả mọi tiếng cùng cao độ). Âm mẫu offline.
- **UI**: thanh điều khiển (mở file/kéo thả, bài mẫu, tua, tốc độ, A–B, tắt tay), phím tắt, camera căn theo dải note của bài. `PlaybackVisualizer` gộp phím của bài và của người chơi.
- **Chưa kiểm chứng bằng tai**: test headless không phát được âm thanh; cần nghe thử độ khớp tiếng–hình trên máy thật.
- Hạn chế đã biết: tách tay cho track gộp có thể nhầm khi một tay nghỉ lâu; note bắt đầu trước điểm tua không được phát.

### Phase 2 — xong (2026-11-21)

- **CameraRig** (`web/src/scene/CameraRig.ts`, toán thuần trong `framing.ts`): 3 chế độ Theo nhạc / Cả bài / Tự do; 3 góc nhìn Người chơi / Từ trên / Nghiêng.
  - Theo nhạc: 2 cửa sổ nhìn trước (1.2 s bắt buộc thấy, 4 s nếu khung không quá rộng), tối thiểu 2 octave, vùng an toàn 15%, zoom vào chỉ khi hẹp hơn 70% trong 1.5 s, zoom ra nhanh. Chuyển động bằng lò xo tắt dần tới hạn.
  - Kéo nền xoay camera → tự chuyển sang Tự do. Camera tính cả phần bị HUD và dock che (`setViewInsets`).
  - Phím ngoài vùng tối dần; phím đang bấm luôn đủ màu.
- **Minimap** 88 phím: dải note của bài, note sắp tới, phím đang kêu theo màu tay, khung vùng nhìn; bấm/kéo để dời camera, cuộn để zoom. Phím tắt `C` (chế độ), `V` (góc nhìn).
- Kiểm chứng: phát demo ở 1.5× ở 1400×800 và 900×700, 2000 frame mỗi cỡ: 0 note bị khuất, camera dời 1 lần. Bài thử nhảy quãng xa (C4 → C6 → C2, gam 5 octave): 0 note bị khuất.

### Phase 3 — xong (2026-11-21)

- **MIDI**: desktop dùng `midir` (Rust, `apps/desktop/src-tauri/src/midi/`), tự phát hiện cắm/rút mỗi 1.5 s, id cổng ổn định `"<tên>#<k>"`; web dùng Web MIDI. Tự nối lại thiết bị dùng lần trước. MIDI out: phát bài ra chính đàn (`MidiOutSink`, bộ lập lịch Rust chính xác ~1 ms trên desktop).
- **Chấm điểm** (`piano-core/src/practice.rs` → WASM): Perfect ≤ 50 ms, Tốt ≤ 120 ms, Sớm/Muộn ≤ 250 ms theo thời gian thật (tự quy đổi theo tốc độ), phím sai, lỡ, combo, độ chính xác có trọng số. Wait mode gom nhóm note bắt đầu trong 40 ms.
- **Luyện tập** (`web/src/practice/`): 3 chế độ Nghe / Luyện tập / Chờ phím (phím `M`), chọn tay luyện (app tắt tiếng tay đó và phát tay còn lại). Wait mode dừng sớm hơn nhóm một chút rồi đặt đúng vị trí, tránh tiếng đệm bị cắt. Màu phím theo kết quả, nhóm đang chờ phát sáng, bảng điểm trực tiếp, thẻ tổng kết cuối bài / cuối vòng lặp. Mặc định không phát lại tiếng từ đàn MIDI (đàn tự kêu).
- **Kiểm chứng**: 50 test Rust; E2E bằng MIDI giả lập (`__piem.midiInject`) trên demo: tay phải ở 1.5× cho 60/62 Perfect, đúng 2 lỡ và 2 sai cố ý; wait mode một tay và hai tay dừng đúng thời điểm từng nhóm, thiếu note hoặc bấm sai thì vẫn chờ.
- **Chưa kiểm chứng với đàn thật**: máy dev không có đàn hay cổng loopback. Kiểm tra bằng `cargo run -p piem-desktop --example midi_ports` (thêm `-- monitor "<id>"` để xem tín hiệu đàn gửi lên).

### Phase 4 — xong (2026-11-21)

- **Đọc MusicXML** (`piano-core/src/musicxml/`, `.mxl` qua zip thuần Rust, chạy cả WASM): chọn part Piano (2 khuông / tên piano), khuông 1 = tay phải, khuông 2 = tay trái; divisions, hợp âm, backup/forward, nhiều bè, dấu nối, grace bỏ qua, tempo/metronome, pedal, số ngón, dynamics. Mở dấu lặp, khung 1/2, D.C./D.S./Coda/Fine (qua `<sound>`). `Song.measures` theo thứ tự phát để con trỏ bản nhạc chạy đúng. Cảnh báo: số ô nhịp lệch giữa các part, ô nhịp sai trường độ, không thấy part piano.
- **OMR** (`crates/omr`): đọc log Audiveris thành tiến độ (20 bước nhận dạng mỗi trang, trọng số theo thời gian đo thật), huỷ bằng `taskkill /T` (Audiveris tạo tiến trình con), giới hạn 15 phút, cache theo sha256 (phiên bản Audiveris + nội dung file). Desktop: lệnh Tauri `omr_*`, cache ở app cache dir. Web: `apps/server` (axum, `npm run server`, cổng 8787, hàng đợi 1 job, Vite proxy `/api`).
- **Giao diện**: "Mở bài" nhận MIDI / MusicXML / PDF / ảnh; hộp tiến độ OMR có Huỷ; màn hình kiểm tra (PDF gốc qua pdf.js bên cạnh bản nhận dạng qua OSMD, danh sách cảnh báo bấm vào thì khoanh ô nhịp, "Mở bằng MuseScore để sửa", "Dùng bài này"); panel bản nhạc (phím `N`) có con trỏ theo `player.time`, tô note theo tay, bấm ô nhịp để tua.
- **Kiểm chứng**: 2 PDF mẫu qua server thật với cache trống — tiến độ hiện đúng từng bước, cảnh báo thiếu ô 1 và 5 của Ave Maria hiện đúng, nạp bài được (228 note, 2 tay); huỷ giữa chừng không để lại tiến trình Audiveris. Con trỏ: 81/81 vị trí tua đúng ô nhịp; khi phát 1.5× đúng 100% nếu cách đầu ô nhịp hơn 100 ms.
- **Chưa kiểm chứng**: luồng OMR trên desktop (lệnh Tauri biên dịch và có test Rust nhưng chưa bấm từ giao diện), nút "Mở bằng MuseScore" (máy dev chưa cài MuseScore), số ngón trên bản nhạc thật (2 file mẫu không có).

### Phase 5 — xong (2026-11-21)

- **Gán ngón** (`piano-core/src/fingering/`, Viterbi theo nhóm hợp âm, chi phí kiểu Parncutt dùng khoảng cách phím thật): gam Đô trưởng tay phải ra đúng ngón chuẩn, Ode to Joy 3 3 4 5 5 4 3 2 1; giữ số ngón in trên bản nhạc; ~5.600 note < 16 ms (wasm release).
- **Bàn tay** (`web/src/scene/hands/`, mô hình WebXR generic hand MIT qua `blender/prepare_hands.py` → `assets/models/hands.glb`): shader fresnel bán trong suốt vẽ 2 lượt, IK giải tích từng ngón, ngón tới phím trước 110 ms, theo phím lún, số ngón trên đầu ngón đang bấm. Thang âm/note đơn: sai số ≤ 1.5 mm.
- **Trong app**: App gán ngón khi nạp bài rồi đưa cho bàn tay; nút "Bàn tay" trong panel camera, phím `B`. Camera chừa thêm chỗ cho bàn tay khi tay đang hiện.
- **Bản nhạc cho MIDI** (`piano-core/src/notation/`): MIDI → MusicXML (lượng tử hoá theo lưới nhịp, liên ba, nhiều bè, dấu nối, hoá biểu Krumhansl–Schmuckler, số ngón, pedal), hiện trong panel bản nhạc với con trỏ như bài MusicXML.
- **Hạn chế**: cổ tay chưa xoay nên quãng tám / hợp âm rộng lệch 5–17 mm; MIDI chơi tự do không có lưới nhịp sẽ ra nhịp sai; ở cửa sổ thấp (≤ 800 px) khi mở panel bản nhạc, góc Nghiêng phải lùi camera khá xa.

### Panel bản nhạc cho bài dài (2026-11-22)

- **Một dòng / nhiều dòng**: một dòng dùng `renderSingleHorizontalStaffline` của OSMD, cuộn ngang mượt để con trỏ đứng ~30% bề ngang; lăn dọc = cuộn ngang. OSMD giới hạn mỗi dải 32767 px (~350 ô nhịp) nên bài dài hơn thành vài dải chồng nhau — panel giữ cả chiều dọc theo con trỏ và nhảy thẳng (không trượt) khi sang dải mới.
- **Cuộn tay**: lăn chuột / kéo thanh cuộn / kéo bản nhạc → ngừng tự cuộn, nút "Về con trỏ"; tự theo lại khi bấm nút, bấm ô nhịp, tua, hoặc đang phát mà 5 s không cuộn. Kéo bản nhạc không bị tính là bấm để tua.
- **Hiệu năng đo được** (Edge headless): 304 ô nhịp / 2.375 note — vẽ 0.2–0.3 s; 1.008 ô nhịp / 7.875 note — vẽ 0.6 s; tua xa nhất ≤ 3 ms, mỗi bước con trỏ ≤ 0.1 ms. Không cần vẽ lười theo đoạn.
- **Lật trang**: vẽ nhiều dòng như thường, panel chia 2 ô cao đúng một dòng: ô chứa dòng đang chơi là bản vẽ thật (con trỏ, tô màu), ô kia là bản sao tĩnh dịch tới dòng kế tiếp; dòng chẵn ở ô trên, dòng lẻ ở ô dưới, nên mỗi lần sang dòng chỉ đổi thứ tự 2 ô — không vẽ lại, liền mạch. Bấm vào dòng đọc trước để tua. Kiểm chứng: 4 lần lật liên tiếp khi phát đều đúng dòng và liền mạch; bài thật có part hát bị ẩn chạy đúng.
- **Sửa lỗi**: đổi bài khi bản nhạc cũ còn đang vẽ dở → bản cũ nằm chồng lên bài mới (mỗi lần vẽ giờ dùng khung con riêng).

### Cài đặt, cập nhật, Android (2026-11-21)

- **Cài đặt**: bảng trượt từ phải (camera & bàn tay, bản nhạc, đàn MIDI, âm thanh/bù độ trễ, phím tắt, thông tin & cập nhật). HUD chỉ còn tên app + phím đang chơi.
- **Cập nhật desktop**: tauri-plugin-updater, bộ cài NSIS ký minisign, `requireSignedVersion` chống ép cài bản cũ, cài cần xác nhận (nút khoá 0.7 s). `scripts/release.mjs` build + sinh `latest.json`. Kiểm chứng trên app thật (WebView2 điều khiển qua cổng debug, `PIEM_UPDATE_DRY_RUN=1`): phát hiện bản mới, tải, kiểm chữ ký; bộ cài bị sửa 1 byte bị từ chối. **Máy chủ cập nhật: GitHub Releases** của repo public chỉ chứa bản phát hành `dainn-dev/piem-releases`; bản đầu tiên **v0.2.0** (bộ cài NSIS + `.sig` + `latest.json` + APK). Endpoint `.../releases/latest/download/latest.json` trả về 0.2.0; bộ cài tải về trùng byte bản đã ký, chữ ký minisign hợp lệ với khoá công khai trong app, trusted comment có `version:0.2.0`.
- **Cập nhật web**: `version.json` sinh khi build, so mã build → mời tải lại.
- **Android**: Tauri Android (arm64), midir / OMR / updater chỉ build cho desktop. Đã cài và chạy trên máy thật (Android 16, arm64): phát bài, bản nhạc, bàn tay chạy. APK release ký bằng keystore riêng (`~/.tauri/piem-android.jks`, PKCS12 RSA 4096, mật khẩu DPAPI) qua `npm run release:android`.
- **Bố cục điện thoại**: MainActivity báo vùng an toàn (thanh hệ thống, tai thỏ) → `--native-safe-*`; nằm ngang thì ẩn thanh hệ thống (vuốt để hiện tạm). Màn hình thấp (`max-height: 600px`, ngang): minimap chỉ còn dải phím, thanh luyện tập một hàng, thanh tua nằm ở mép transport, nút chỉ biểu tượng, bảng nhạc 76 px → đàn 3D còn 48% (1067×480) / 40% (900×420) chiều cao. Màn hình dọc hẹp (`max-width: 640px`): nút phát cạnh hàng mở bài, tốc độ/lặp/tay xuống hàng dưới. Nút chạm ≥ 36 px, không tràn ngang ở 360–480 px. HUD + nút Cài đặt luôn nằm trên bảng nhạc thả nổi.
- **Camera**: UI che quá 88% chiều cao (điện thoại dọc khi mở bản nhạc) → thu insets theo tỉ lệ thay vì bỏ hẳn (trước đó đàn căn giữa cả màn hình và nằm dưới dock).

### 0.3.0 — giao diện điện thoại, bản web công khai (2026-11-21)

- **Điện thoại ngang**: chế độ Nghe / Luyện tập / Chờ phím, thanh luyện tập và nút đàn MIDI lên hàng trên cùng cạnh nút Cài đặt (thiếu chỗ thì thanh luyện tập xuống dòng, căn phải); dock chỉ còn minimap + điều khiển → đàn 3D chiếm 51% (Nghe) / 69% (Luyện tập) chiều cao ở 1067×480. Minimap 48–52 px vẫn có piano roll (dải phím mỏng lại).
- **Điện thoại dọc**: thanh điều khiển 2 hàng (`[−] 100% [+]` · A B ✕ · bàn tay); piano roll cao ~28% màn hình (note rơi xuống phím), thấp lại khi mở bản nhạc.
- Tốc độ chỉnh bằng nút − / + (bỏ thanh kéo); nút tay trái / phải có hình bàn tay (nhìn từ mu bàn tay, tay trái lật gương). Bỏ nút Bài mẫu.
- Bảng bản nhạc (cả vị trí đã lưu) luôn nằm dưới hàng nút trên cùng và cách mép trái/phải 6 px — vuốt từ mép là thao tác hệ thống trên Android.
- Biểu tượng Android: adaptive icon từ `apps/desktop/icon.png` trên nền `#141519` (trước là logo mặc định Tauri).
- **Bản web công khai**: https://piano.dainn.online — nginx + Cloudflare Tunnel riêng (`piem`) trong Docker trên máy chủ nhà, không cần root (`deploy/pi/`, `scripts/deploy-web.mjs`). `/api` trả 503 kèm thông báo (chưa có server OMR trên máy chủ này).

## Rủi ro

- **Chất lượng OMR**: PDF xuất từ phần mềm nhận tốt, scan khá, ảnh chụp kém → thử sớm ở Phase 0.
- **Ngón tay trông thiếu tự nhiên**: phụ thuộc thuật toán gán ngón; tay cách điệu giảm kỳ vọng; cho sửa ngón.
- **Độ trễ âm thanh**: tai nghe Bluetooth 150–250 ms → bù bằng `outputLatency` + slider hiệu chỉnh.
- **License**: Audiveris AGPL-3.0 (gọi như chương trình riêng); AutoPiano GPL-3.0 chỉ tham khảo ý tưởng, không chép code.
