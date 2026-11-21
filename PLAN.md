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

### Gõ nhịp (2026-11-21)

- `web/src/audio/metronome.ts`: lưới phách từ `Song.measures` (ô lấy đà đầu bài tính lùi từ cuối ô; nhịp ghép 6/8 · 9/8 · 12/8 nhấn phụ đầu mỗi nhóm 3), tiếng tíc tổng hợp Web Audio cùng AudioContext với tiếng đàn, máy đếm nhịp tự do theo BPM, tap tempo. `MetronomeController`: cài đặt (localStorage), quy đổi đồng hồ khi phát bài ra MIDI.
- Player lên lịch tíc trong cùng vòng lập lịch với nốt (cùng các đoạn đã xử lý loop) → khớp tốc độ / lặp A–B / tua. Đếm vào: mốc bắt đầu lùi một ô nhịp; chỉ khi người dùng bấm Phát (`play({ countIn: true })`), không khi chế độ Chờ phím phát tiếp.
- Sửa lỗi có sẵn của `segments()`: mép vòng lặp tính bằng phép trừ số thực lệch (7.2 − 4.8 = 2.4000000000000004) → nốt / phách nằm đúng tại A bị bỏ ở một số vòng; giờ gán thẳng A / B.
- Kiểm chứng (âm thanh thật, Edge): 100% tíc mỗi 0,6 s mẫu 0111; 50% mỗi 1,2 s; đếm vào đúng 4 tíc, bài chạy sau 2,5 s; loop ô 2 → phách mạnh đầu mọi vòng; tự do 120 BPM mỗi 0,5 s.

### Nghe tiếng đàn qua micro (2026-11-21, cần chỉnh thêm trên đàn thật)

Cho đàn cơ / đàn không cắm được dây (kiểu Simply Piano): micro → nhận nốt → cùng đường chấm điểm / chờ phím như MIDI.
Đàn có USB/MIDI vẫn nên dùng dây (chính xác, trễ thấp); micro là phương án dự phòng.

**Thuật toán** (`piano-core/src/listen`, Rust → WASM `NoteListener`, bước 10 ms):
1. Hai độ phân giải FFT: 2048 mẫu cho phím ≥ C5, 4096 cho phím trầm hơn; phổ nén log, trừ nhiễu nền thích nghi, tự chỉnh mức (AGC), 0,5 s đầu chỉ học nhiễu.
2. **Khởi âm**: thông lượng phổ toàn dải (đã trừ nhiễu nền) vượt ngưỡng tuyệt đối + tương đối so với lịch sử.
3. **Nhận nốt** 80 ms sau khởi âm: mỗi phím đọc các bồi âm h·f0·√(1+B·h²) (chỉ nhận đỉnh thật, tần số nội suy trong ±30 cent),
   so mức tăng với trước khởi âm; số bồi âm làm bằng chứng theo âm vực (5/4/3/1); cần có bồi âm cơ bản (nới cho phím trầm),
   đủ độ phủ bồi âm; xét từ ứng viên mạnh nhất, bỏ ứng viên mà phần lớn bồi âm đã được nốt nhận trước / nốt đang vang giải thích.
4. **Dựa vào bản nhạc** (`web/src/input/mic/hints.ts`, ~20 lần/giây): nốt đang chờ / sắp tới của tay đang luyện có ngưỡng ×0,45;
   nốt app đang tự phát (tay còn lại) và quãng 8 / 12 / 15… của chúng bị bỏ trừ khi cũng là nốt đang chờ; khi có gợi ý,
   nốt ngoài gợi ý cần mạnh hơn ×1,8. Tiếng gõ nhịp đặt ở tần số lệch ¼ cung nên không bị nghe nhầm thành nốt.
5. Tự đo độ lệch chuẩn của đàn (A4 430–450 Hz) từ các nốt nhận chắc chắn.

**App**: AudioWorklet thu micro (tắt khử vọng / lọc ồn / tự chỉnh âm lượng của trình duyệt) → bộ nghe → InputRouter nguồn `'mic'`
(không phát lại tiếng) → PracticeController (cho phép trễ tới 0,3 s, thời điểm đã quy về `performance.now`). Cài đặt → *Nghe qua micro*:
bật, chọn micro, đồng hồ mức âm, độ nhạy Thấp/Vừa/Cao, A4 đo được + *Đo lại*; nút trạng thái micro cạnh nút đàn MIDI.
Quyền micro: Windows (WebView2 tự hỏi), Android (`RECORD_AUDIO`), macOS (`NSMicrophoneUsageDescription` trong `Info.plist`).

**Kiểm chứng** (chưa có đàn thật):
- 12 test Rust với tiếng piano tổng hợp (nốt đơn, hợp âm không nốt thừa, quãng 8, nốt lặp, bass/treble, ồn, lệch chuẩn 446 Hz,
  tiếng app lọt vào, nốt nhỏ chỉ nhận khi có gợi ý, cỡ khối đầu vào).
- Audio dựng từ mẫu Salamander (piano thu thật), có gợi ý bản nhạc — độ đúng / độ bắt (precision / recall):
  bài mẫu 0,99 / 0,96 (thêm vang + ồn phòng: 0,96 / 0,85); luyện tay phải khi app phát tay trái 0,98 / 0,94 (phòng: 1,00 / 0,84);
  hợp âm 0,93 / 0,88; gam 0,88 / 0,97. Chơi tự do (không gợi ý): bài mẫu 0,92 / 0,78, hợp âm 0,78 / 0,67. Lệch thời gian +6 ± 6 ms.
- Trọn đường micro giả lập của Edge (phát WAV làm micro) ở chế độ Chờ phím: 12/12 nhóm nốt đúng, bài chạy tiếp theo từng nốt.

**Còn hạn chế / cần đàn thật**: nốt A0–C1; cùng một nốt lặp rất nhanh (< ~130 ms); hợp âm khi chơi tự do; ngưỡng mới chỉnh trên
mẫu âm và tiếng ồn giả lập — cần thu vài đoạn trên HP508 / đàn cơ qua micro điện thoại / laptop để chỉnh (test `debug_file`
đọc file f32 thô qua `LISTEN_FILE`).

### Cập nhật trong app cho Android (0.4.2, 2026-11-21)

- Web (`platform/updater.ts`): đọc `api.github.com/repos/<release repo>/releases/latest` (repo lấy từ `release.config.json`
  lúc build), so phiên bản, lấy APK + `digest` SHA-256 do GitHub công bố.
- `MainActivity` (`PiEmNative.downloadUpdate` / `installUpdate`): tải về cache/updates, kiểm SHA-256, tên gói, chữ ký trùng
  bản đang cài; mở trình cài đặt qua FileProvider (`REQUEST_INSTALL_PACKAGES`; lần đầu mở trang cấp quyền).
- Thử trên máy thật (vivo, Android 16): bản thử 0.4.0 tự thấy 0.4.1 khi mở app → tải → kiểm → trình cài đặt → lên 0.4.1.
  vivo thêm cảnh báo "App registration verification failed" (app ngoài cửa hàng) — tích ô xác nhận để cài tiếp.

## Kế hoạch: kết nối không dây với đàn điện (chưa làm)

### Mục tiêu

Chơi, chấm điểm, chờ phím và phát bài ra đàn như khi cắm USB, nhưng không dây — trên Windows, macOS, Android và bản web.
Kết nối ngay trong app (quét → chọn đàn → kết nối), tự nối lại đàn dùng lần trước, không kẹt phím khi rớt kết nối.
Độ trễ thêm so với USB: trung vị ≤ 20 ms, dao động (p95) ≤ 10 ms sau hiệu chỉnh.

### Đàn của người dùng: Roland HP508

HP508 **không có Bluetooth MIDI**. Kết nối không dây chính hãng là **Wi-Fi qua USB adapter của Roland** (WNA1100-RL — đã ngừng
bán; ONKYO UWF-1 thay thế) cho tính năng *Wireless Connect* của các app Roland; Roland không công bố giao thức MIDI qua Wi-Fi.
Đàn có cổng **USB Computer** (nối máy tính, USB MIDI). Ba hướng, theo thứ tự đề xuất:

| Hướng | Cần | Ưu | Nhược |
|---|---|---|---|
| **A. Bộ chuyển USB → Bluetooth MIDI** (vd. CME WIDI Uhost) cắm cổng USB Computer của đàn | Mua bộ chuyển (~70–90 USD); đàn ở chế độ USB MIDI chuẩn (class-compliant) | Đàn thành thiết bị BLE MIDI chuẩn → dùng nguyên kế hoạch BLE bên dưới (Windows, macOS, Android, Chrome) | Độ trễ BLE (~10–30 ms, bù được); thêm một thiết bị cần sạc/cấp nguồn |
| **B. Cầu nối Raspberry Pi qua Wi-Fi** (Pi Zero 2 W cắm cổng USB Computer, đọc MIDI qua ALSA, gửi qua WebSocket / RTP-MIDI) | Một Pi nhỏ (~15–20 USD) | Không phụ thuộc Bluetooth, chạy được cả nơi không có BLE API (WebView, Safari); Wi-Fi nội bộ thường trễ thấp | Phải làm thêm phần mềm cầu nối; Wi-Fi có thể giật; bản web (HTTPS) khó nối `ws://` trong mạng LAN — chủ yếu cho app desktop/Android |
| C. Adapter Wi-Fi Roland sẵn có | Chỉ nếu bạn đã có WNA1100-RL / UWF-1 | Không mua thêm | Giao thức chưa rõ: W0 kiểm tra đàn có quảng bá phiên RTP-MIDI (`_apple-midi._udp`) trong mạng không; nếu là giao thức riêng → bỏ |

Đề xuất: **A** nếu chấp nhận mua bộ chuyển (ít việc nhất, dùng chung code với mọi đàn BLE khác); **B** nếu muốn tận dụng
Raspberry Pi và không ngại độ giật của Wi-Fi. Có thể làm A trước, B sau.

### Chọn công nghệ

| Cách | Dùng khi | Ghi chú |
|---|---|---|
| **Bluetooth LE MIDI** (chuẩn MMA, 2015) | Đàn có "Bluetooth MIDI" sẵn (nhiều đàn Roland, Kawai, Casio, Yamaha đời mới) | Hướng chính. Gói tin có mốc thời gian 13 bit (ms) → khử dao động được. Service `03B80E5A-EDE8-4B33-A751-6CE34EC4C700`, characteristic `7772E5DB-3868-4112-A1A9-F2669D106BF3` |
| Bộ chuyển BLE MIDI (Yamaha MD-BT01 / UD-BT01, CME WIDI…) | Đàn chỉ có USB / MIDI 5 chân | Đàn hiện ra như thiết bị BLE MIDI → cùng một đường code |
| RTP-MIDI (Wi-Fi) / cầu nối Raspberry Pi | BLE trên Windows quá trễ, hoặc đàn không có BLE | Giai đoạn tuỳ chọn |
| Bluetooth **audio** của đàn | — | Chỉ phát tiếng ra loa đàn, **không phải MIDI**; app cần ghi rõ để người dùng khỏi nhầm |

Hỗ trợ BLE MIDI theo nền tảng:

| Nền tảng | Cách làm | Ghi chú |
|---|---|---|
| Windows / macOS (Tauri) | Rust `btleplug` (WinRT / CoreBluetooth) nói thẳng GATT BLE MIDI, app tự quét/kết nối | Không cần ghép đôi trong cài đặt hệ thống (ghép BLE MIDI trên Windows rất rối). USB vẫn qua midir như cũ. macOS cần `NSBluetoothAlwaysUsageDescription` trong Info.plist |
| Android (Tauri) | Plugin Kotlin: quét BLE lọc theo service MIDI → `MidiManager.openBluetoothDevice()` (API 23+), xin `requestConnectionPriority(HIGH)` | WebView Android không có Web MIDI / Web Bluetooth → bắt buộc native. Tiện thể dùng `MidiManager` cho **MIDI USB trên Android** (hiện chưa có) |
| Web — Chrome / Edge (desktop, Android) | Web Bluetooth + bộ giải mã BLE MIDI | Cần HTTPS (piano.dainn.online có) và cú bấm của người dùng để mở hộp chọn thiết bị |
| Web — Safari / Firefox | Không có Web Bluetooth | Báo rõ, gợi ý Chrome/Edge hoặc bản desktop |

### Kiến trúc

- **Bộ mã hoá/giải mã BLE MIDI viết một lần** trong `piano-core` (Rust, có test), dùng qua WASM cho web và trực tiếp trong
  desktop: tách gói (header + timestamp), running status, nhiều sự kiện trong một gói, SysEx kéo dài nhiều gói, mốc thời gian
  quay vòng 13 bit. Chiều ra (phát bài ra đàn): đóng gói theo MTU (mặc định 20 byte, xin MTU lớn hơn nếu được).
- **Thêm backend vào `MidiService`** (`web/src/input/types.ts`), không đổi phần còn lại của app:
  `MidiDevice` thêm `transport: 'usb' | 'ble'` (+ độ mạnh sóng khi quét); dịch vụ thêm `scan()` / `stopScan()` cho BLE.
  Desktop: lệnh Tauri `ble_*` + sự kiện (như `midi_*` hiện có). Android: plugin Tauri mobile. Web: `midiBluetooth.ts`.
- **Mốc thời gian sự kiện**: `MidiNoteEvent.time` hiện là lúc frontend nhận. Với BLE, dựng lại thời điểm bấm từ timestamp
  trong gói (đồng bộ đồng hồ đàn ↔ `performance.now()` bằng trượt cửa sổ tối thiểu) → chấm điểm không bị dao động
  của khoảng kết nối BLE (7,5–30 ms).

### Độ trễ và chấm điểm

- Bù **độ trễ đầu vào** riêng cho từng thiết bị (USB ≈ 0, BLE ≈ 10–30 ms), trừ vào thời điểm sự kiện trước khi chấm.
- **Hiệu chỉnh bằng máy đếm nhịp** (đã có): bật gõ nhịp, bấm một phím đúng phách 8–16 lần → lấy trung vị độ lệch làm độ trễ
  đầu vào; lưu theo tên thiết bị.
- Windows 11: thử xin thông số kết nối ưu tiên thông lượng (`BluetoothLEPreferredConnectionParameters`) để giảm khoảng kết nối.

### Trải nghiệm

- Cài đặt → Đàn MIDI: mục **Bluetooth** — nút Quét, danh sách đàn tìm thấy (tên, sóng), Kết nối / Ngắt; nút trạng thái
  trên thanh luyện tập hiện biểu tượng Bluetooth và tên đàn.
- Tự nối lại đàn dùng lần trước khi mở app / khi đàn bật lại; rớt kết nối → nhả mọi phím đang giữ (như rút USB),
  báo và tự thử lại.
- Gợi ý theo hãng: tắt kết nối Bluetooth MIDI ở app điện thoại khác (một đàn chỉ nhận một kết nối BLE MIDI),
  bật chế độ Bluetooth MIDI trên đàn, bộ chuyển cho đàn chỉ có USB.

### Lộ trình

| Giai đoạn | Nội dung | Kiểm chứng |
|---|---|---|
| **W0. Khảo sát** | HP508: xác nhận cổng USB Computer chạy USB MIDI chuẩn (máy tính nhận không cần driver Roland), chọn hướng A/B/C; với bộ chuyển BLE: quét/kết nối, ghi log gói BLE MIDI trên Windows, macOS, Android; đo độ trễ | Bảng độ trễ/dao động theo nền tảng; chốt hướng kết nối |
| **W1. Codec BLE MIDI** | Rust trong `piano-core` + WASM, đồng bộ đồng hồ | Test với gói mẫu (gói chuẩn, nhiều sự kiện, SysEx nhiều gói, timestamp quay vòng); fuzz không panic |
| **W2. Desktop** | `btleplug`: quét, kết nối, nhận/gửi, tự nối lại; UI Bluetooth trong Cài đặt | Cắm USB **và** nối BLE cùng lúc với một đàn, so thời điểm cùng một nốt → độ trễ/dao động thật; rớt sóng không kẹt phím |
| **W3. Android** | Plugin Kotlin `MidiManager` (BLE + USB), quyền Bluetooth (Android 12+: `BLUETOOTH_SCAN` / `BLUETOOTH_CONNECT`) | Trên máy thật: luyện tập + chờ phím qua BLE; MIDI USB qua cáp OTG |
| **W4. Web** | Web Bluetooth (Chrome/Edge) dùng codec WASM | piano.dainn.online trên Chrome Windows và Chrome Android |
| **W5. Hiệu chỉnh + hoàn thiện** | Độ trễ đầu vào theo thiết bị, hiệu chỉnh bằng gõ nhịp, thông báo/gợi ý | Sau hiệu chỉnh, chơi đúng nhịp → phần lớn "Perfect" như khi dùng USB |
| W6. Wi-Fi (hướng B / C) | Cầu nối Raspberry Pi (ALSA → WebSocket, có tự tìm trong mạng qua mDNS) và/hoặc RTP-MIDI; backend `MidiService` mới cho desktop/Android | Làm nếu chọn hướng B, hoặc nếu BLE trên Windows không đạt |

### Rủi ro

- **BLE trên Windows trễ/dao động hơn macOS/Android** (khoảng kết nối 15–30 ms) → timestamp + bù độ trễ; nếu vẫn kém thì W6.
- Hành vi khác nhau giữa hãng (chế độ Bluetooth MIDI phải bật tay, đàn chỉ nhận một kết nối) → gợi ý trong app, test trên đàn thật.
- Phát bài ra đàn qua BLE: băng thông thấp, đoạn nhạc dày có thể trễ → giới hạn mật độ / cảnh báo; ưu tiên chiều vào (chơi, chấm điểm).
- Cần thiết bị thật để kiểm chứng; máy dev chưa có đàn BLE.

## Rủi ro

- **Chất lượng OMR**: PDF xuất từ phần mềm nhận tốt, scan khá, ảnh chụp kém → thử sớm ở Phase 0.
- **Ngón tay trông thiếu tự nhiên**: phụ thuộc thuật toán gán ngón; tay cách điệu giảm kỳ vọng; cho sửa ngón.
- **Độ trễ âm thanh**: tai nghe Bluetooth 150–250 ms → bù bằng `outputLatency` + slider hiệu chỉnh.
- **License**: Audiveris AGPL-3.0 (gọi như chương trình riêng); AutoPiano GPL-3.0 chỉ tham khảo ý tưởng, không chép code.
