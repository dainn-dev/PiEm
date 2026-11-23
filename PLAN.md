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

### Đa ngôn ngữ: Tiếng Việt / English (2026-11-21)

- `web/src/i18n`: kiểu gettext — câu tiếng Việt trong code là khoá, `t('Mở bài')`, tham số `{v}`; `en.ts` (~400 câu) có kiểu
  `MsgKey` nên thiếu bản dịch là lỗi typecheck. `fmtInt` / `fmtDec` / `locale()` định dạng số, ngày theo ngôn ngữ.
- Cài đặt → **Ngôn ngữ · Language**; lần đầu theo `navigator.languages`; lưu `piem.lang`; `<html lang>` theo ngôn ngữ.
  Root (main.tsx) theo dõi ngôn ngữ → vẽ lại cả cây (engine 3D / âm thanh không khởi động lại); nhãn phím 3D dựng lại.
- Tên nốt: tiếng Anh dùng Do Re Mi (fixed-do) hoặc C D E (mặc định tiếng Anh = C D E).
- Kiểm chứng: quét chữ / tooltip / aria-label ở các màn hình chính khi chạy tiếng Anh — so với bản tiếng Việt không còn
  câu chưa dịch; bố cục tiếng Anh không tràn ở máy tính, điện thoại ngang / dọc.
- Chưa dịch: thông báo do phần Rust tạo (cảnh báo nhận dạng OMR, lỗi đàn MIDI / cập nhật của bản desktop), tiến độ do server
  OMR gửi, và thông báo đã hiện trước khi đổi ngôn ngữ.

### 0.5.0 — bài học, luyện ngón, lộ trình, bài hát (2026-11-21)

- `web/src/learn/`: `levels.ts` (40 mức, 6 nhóm: tìm phím, luyện ngón, đọc nốt, hợp âm & quãng, chuỗi & gam, luyện tai),
  `Trainer.ts` (chấm một phím / chuỗi / hợp âm, luyện + thử thách 60 s · 3 mạng, bài theo tiếng tíc chấm độ đều),
  `path.ts` (7 chương, 1–3 sao ở 80 / 90 / 97 %, đạt 1 sao mở bài sau), `session.ts` (buổi tập hằng ngày: khởi động →
  bài mới → ôn → đọc & nghe → thử thách; mục tiêu 10 phút hoặc xong buổi; chuỗi ngày).
- Chỉ lượt luyện đầy đủ mới tính sao / kỷ lục; khối ngắn của buổi tập không tính. Lưu ở `localStorage` `piem.learn`.
- Chương Nhịp: nhóm bài `rhythm` (đọc tiết tấu trên khuông bộ gõ, gõ phím bất kỳ theo tiếng tíc, chấm lệch từng nốt).
- Bài hát: `songs.ts` (DSL → MusicXML, 9 bài phạm vi công cộng), `SongLesson.ts` (Nghe → Chờ phím từng tay → chậm 60 % →
  đúng tốc độ, chấm bằng tổng kết của PracticeController; qua bước cuối ≥ 80 % thì ghi sao), bước `song:…` trong lộ trình
  và khối Bài mới của buổi tập; tab Tự chọn → Bài hát.
- Cài đặt → Tiến độ học: xuất file / sao chép mã JSON, nhập từ file / dán mã, xoá tiến độ (xác nhận ngay trong bảng).
- Đồng bộ tiến độ qua tài khoản: đã có (`learn/progressSync.ts` ↔ `GET/PUT /api/progress`). Chưa có: bài hát có phần đệm tay
  trái phức tạp hơn.

### Giao diện thư viện: Khoá học · Bài hát · Tutor · Cài đặt (2026-11-22)

Chuẩn bị bán license: app mở vào **thư viện** (thanh bên trái; điện thoại: thanh tab dưới đáy), chọn bài thì vào **màn đàn**
toàn màn hình; nút **Thư viện** ở góc trên trái / **Quay lại** trên thanh ngữ cảnh đưa về đúng trang đã mở. Khi thư viện
che màn đàn, vòng render 3D tạm dừng (`PianoScene.setPaused`) để đỡ pin. Popover Học cũ (`LearnButton`) đã bỏ.

- **Khoá học** (`learn/courses.ts`): mỗi bài học = mục tiêu đo được ("Sau bài này bạn sẽ…") + 1–3 thẻ lý thuyết có sơ đồ
  (bàn phím 2D, khuông, hợp âm, đếm phách) + hoạt động chấm điểm (mức bài tập / bài hát) + kỹ năng đạt được + mẹo. Xong bài
  khi mọi hoạt động bắt buộc ≥ 80 %; sao của bài = sao thấp nhất của các hoạt động.
  - **Solo**: 8 chương, 46 bài (làm quen → thế Đô → tiết tấu → đọc khuông → phím đen → gam & hợp âm → toàn bàn phím →
    nâng cao: Minuet, Für Elise, Prelude Đô trưởng). Thứ tự hoạt động của khoá Solo **là** lộ trình (`path.ts` lấy từ đây),
    nên khoá / mở dùng chung.
  - **Đệm hát**: 6 chương, 18 bài (hợp âm ba, C–F–G, nốt trầm → thế đảo, dẫn giọng, giọng Sol / Fa → trầm – hợp âm,
    rải 1-5-8, Pop I–V–vi–IV → hợp âm thứ, vòng Canon → Valse, sinh nhật, bài lễ → hợp âm bảy át, Alberti, Slow rock 12/8).
    Người học chơi tay trái, app phát giai điệu như người hát. Thêm 4 mức hợp âm theo giọng (`acc-*` trong levels.ts).
  - **Luyện kỹ năng**: 7 nhóm × các mức của levels.ts, tự chọn, kèm thử thách 60 giây.
- **Buổi tập hằng ngày theo khoá đang học** (2026-11-22): `progress.focusCourse` chọn khoá mở gần nhất còn bài (không thì
  khoá đầu tiên còn bài) — thẻ "Hôm nay học gì?" và buổi tập dùng chung. Khối Bài mới = bước đang học của khoá đó (Đệm hát:
  kể cả bài hát); Ôn / Khởi động / Đọc & nghe / Thử thách lấy bài của khoá trước, khoá thiếu loại bài thì lấy từ lộ trình
  Solo (Đệm hát chỉ có 6 bài tập). Đổi khoá khi buổi tập chưa bắt đầu → lập lại kế hoạch; kế hoạch ghi `course`, trang chủ
  hiện tên khoá trước danh sách khối. Khoá mở gần nhất lưu theo máy (`piem.library.course`), kế hoạch thì đồng bộ.
- **Cảm giác tiến bộ**: Trainer lưu thêm `history` (độ chính xác từng lượt đầy đủ, giữ lượt đầu + 29 lượt gần nhất) và
  `lessons` (thời điểm xong bài); progressSync gộp cả hai. Giao diện hiện "62 % → 94 %" (lượt đầu → tốt nhất) và đường
  tiến bộ cho từng hoạt động; mục tiêu tick dần theo hoạt động đã qua; màn chúc mừng khi xong bài (sao, kỹ năng mới, thanh
  tiến độ khoá tăng lên); trang chủ có "Học tiếp", vòng phút hôm nay, chuỗi ngày, biểu đồ 7 ngày, tổng bài / sao / giờ,
  danh sách "Kỹ năng bạn đã có"; mỗi chương ghi "Sau chương này bạn có thể…".
- **Bài hát**: thư viện 21 bài phạm vi công cộng (+4 bài tập đệm tự soạn) theo thể loại (thiếu nhi, dân ca, cổ điển, lễ hội)
  × mức **Cơ bản** (một tay, thế 5 ngón, phím trắng) / **Sơ cấp** (hai tay, đổi thế, dấu hoá) / **Trung cấp** (rải, móc kép,
  cổ điển); tìm kiếm; trang bài: Học bài, Học với Tutor, hợp âm trong bài, Đệm hát theo từng kiểu đệm hợp với nhịp.
  DSL bài hát thêm: hợp âm nhiều nốt (`C3+E3+G3h@531`), ký hiệu hợp âm theo ô (`chords`, vẽ `<harmony>` trên bản nhạc),
  nhịp x/8 (6/8, 3/8, 12/8), dấu hoá trong ô nhịp.
- **Sinh đệm** (`learn/arrange.ts`): từ giai điệu + ký hiệu hợp âm sinh tay trái theo 10 kiểu (nốt trầm, khối, trầm – hợp
  âm, Valse, Valse rải, rải 1-5-8, ballad rải, Alberti, Pop, Slow rock); thế bấm chọn gần thế trước nhất (dẫn giọng), ngón
  5-3-1 / 5-2-1. Bài "x~kiểu" = bản đệm, "x#n" = tầng n của Tutor (`songById`).
- **Tutor** (`learn/tutor.ts`): bài có hợp âm → 5 tầng (giai điệu → thêm nốt trầm → hợp âm khối → điệu đệm → bản hoàn chỉnh),
  bài viết sẵn tay trái → 3 tầng (tay phải → tay trái → hai tay). Mỗi tầng: mục tiêu, "tập trung vào", "lỗi hay gặp", cách
  chơi kiểu đệm, các bước (Nghe → Chờ phím phải → trái → hai tay → 60 % → 80 % → đúng tốc độ); tầng sau mở khi tầng trước
  đạt 80 %.
- **Giấy phép** (`web/src/license/`): gói free / trial / pro **lấy từ máy chủ theo tài khoản** (`GET /api/license`), dùng
  thử 14 ngày một lần mỗi tài khoản (`POST /api/license/trial`, cần đăng nhập). `content.ts` quyết định nội dung Pro
  (chương có cờ `pro`; bài hát không ở mức Cơ bản hoặc có cờ `pro`, kể cả bản đệm / tầng Tutor). Chặn ở `actions.play`
  (bảng nâng cấp → dùng thử → chạy tiếp bài), buổi tập hằng ngày chỉ xếp bài được phép. **Chặn thật nằm ở máy chủ**:
  gói thân bài Pro chỉ phát cho tài khoản có quyền (xem mục *Nội dung học qua CMS* bên dưới). `PIEM_CONTENT_OPEN=1` =
  bản xem trước (mọi gói đều phát). Dev hook: `__piem.license.enforce(true)`, `.set('pro')`.
- **Chấm đệm theo hợp âm**: matcher (`piano-core/src/practice.rs`) thêm `looseLeft` — note tay trái khớp mọi phím cùng
  tên nốt, nên thế đảo / quãng tám khác bản mẫu vẫn đúng; tay phải vẫn đúng phím. Wait mode: nốt tay trái cùng tên trong
  một nhóm chỉ cần bấm một lần, `satisfied` ghi cao độ trong bài để hình ảnh tô đúng. Bật cho mọi bài có tay trái sinh từ
  hợp âm (bản đệm "x~kiểu", tầng 2–5 của Tutor); thanh bài hát ghi "Tay trái: thế đảo nào cũng được". 3 test mới.
- **Nốt rơi** (`ui/FallingNotes.tsx`): nút "Nốt rơi" trên thanh điều khiển thay bảng bản nhạc bằng nốt rơi xuống dải phím
  2D (thu theo vùng nốt của bài, tối thiểu 2 quãng tám), màu theo tay, số ngón trên thanh nốt, tay app tự phát vẽ mờ;
  camera chừa chỗ như bảng bản nhạc; nhớ lựa chọn (`piem.falling`).
- Kiểm chứng: typecheck + build; dựng thử cả 21 bài × mọi kiểu đệm × mọi tầng Tutor (271 bản MusicXML, đủ phách); E2E Edge
  headless: các trang thư viện (máy tính, điện thoại dọc, tiếng Anh), vào bài học → màn đàn → Quay lại, buổi tập hằng ngày,
  màn chúc mừng khi xong bài.
- E2E thêm: bật khoá → bài Pro hiện bảng nâng cấp → dùng thử → bài chạy tiếp; Đệm hát Chờ phím tay trái, bấm Mi3–Sol3–Đô4
  cho bản mẫu Đô3–Mi3–Sol3 → 3 perfect, 0 sai, sang hợp âm kế; nốt rơi khi phát bài.
- Chưa có: thanh toán quốc tế (L4); bài hát có bản quyền (cần xin phép) cho Đệm hát. Đã làm sau (2026-11-22): khoá
  Sáng tác / chia sẻ / đồng bộ bài / hạn mức OMR theo gói (mục *Khoá Pro theo bảng Free / Pro* bên dưới), lời bài hát
  trên bản nhạc, ảnh bìa sinh tự động.

### Khoá Pro, lời bài hát, ảnh bìa, buổi tập theo khoá (2026-11-22)

- **Sáng tác chỉ cho Pro** (người dùng chốt 2026-11-22, thay dòng "Sáng tác: Free = Piano" của bảng Free / Pro): vào
  chế độ Sáng tác / sửa bản sao của bài chia sẻ → `gate('compose')` mở bảng nâng cấp (dùng thử xong vào tiếp). Xem link
  chia sẻ chỉ-xem vẫn mở cho mọi người. Bảng nâng cấp dùng chung ngoài Thư viện: `license/upgrade.ts`
  (`requestUpgrade`, `gate`, `upgradeFromError`, `requestSignIn`) + `license/UpgradeHost.tsx` dựng một lần trong App.
- **Máy chủ** (chỉ khi `PIEM_CONTENT_OPEN` tắt): `PUT /api/pieces` (lưu / đồng bộ bài), tạo link chia sẻ, mời sửa chung
  → 403 `code: "pro_required"` cho Free (đọc, xoá, xuất dữ liệu, link cũ vẫn dùng được); OMR cần đăng nhập (401
  `sign_in_required`), chỉ cho Pro / dùng thử (Free 403 `pro_required`, chốt 2026-11-23) và đếm trang theo tháng giờ
  Việt Nam — Pro 200 (403 `omr_quota`); `GET /api/license` trả
  `omrPagesUsed / omrPagesLimit / omrPagesResets` (Tài khoản hiện "đã dùng x/y trang"). Đồng bộ tiến độ học vẫn miễn phí.
  Lỗi có `code` → app mở bảng nâng cấp / hộp đăng nhập. Trang cộng PDF theo cây trang (`lopdf`), TIFF nhiều trang đếm
  từng trang; hoàn trang khi huỷ lúc đang chờ / máy chủ không nhận / kết quả từ bộ nhớ đệm (`account/quota.rs`).
- **Lời bài hát**: trường `lyrics` (theo ô như `chords`; `-` nối âm tiết, `_` nốt không lời) ở `content/` → mục lục / gói
  → `songXml` vẽ `<lyric>`; Strapi có trường `lyrics`; `validate` kiểm số âm tiết ≤ số nốt từng ô. Bảng bản nhạc bật vẽ lời
  (`drawLyrics`), nên MusicXML người dùng mở có lời cũng hiện lời. Đã thêm lời nguyên ngữ phạm vi công cộng cho 13 bài
  (Twinkle ×2, Mary, Hot Cross Buns, London Bridge, Frère Jacques, Happy Birthday, Jingle Bells, Au clair de la lune,
  Old MacDonald, Row Row, Yankee Doodle, We Wish You); lời dịch tiếng Việt thường còn bản quyền nên không đưa vào.
- **Ảnh bìa**: `ui/library/CoverArt.tsx` — SVG sinh theo mã bài (màu theo thể loại lệch sắc độ, khuông + nét giai điệu,
  có / không nối móc), dùng ở thẻ bài hát, trang bài, Tutor.
- **Buổi tập hằng ngày theo khoá đang học**: xem mục 0.5.0 ở trên.

### Lớp học — bản tối thiểu (2026-11-22, người dùng chọn làm; các mặc định dưới đây chờ duyệt)

- **Ai làm gì**: mở lớp cần Pro / dùng thử khi bật khoá (403 `pro_required`; hết Pro thì lớp cũ vẫn chạy), tối đa 10 lớp
  đang mở / giáo viên, 60 học sinh / lớp, 200 bài giao / lớp. Học sinh (Free cũng được) vào lớp bằng mã 6 ký tự (không
  phân biệt hoa thường; 20 lần thử / 30 s); khi vào lớp đồng ý cho giáo viên xem **tóm tắt** tiến độ.
- **Giáo viên thấy**: tên hiển thị (không có thì phần trước @ của email — không lộ email), ngày tập gần nhất, chuỗi ngày,
  phút 7 ngày, số bài đã xong, từng bài giao: xong / điểm tốt nhất. Máy chủ tính từ bản tiến độ đồng bộ (giờ Việt Nam,
  cùng quy tắc chuỗi ngày với app); giáo viên không đọc được bản tiến độ thô.
- **Bài giao**: mã bài học của khoá ("solo.…", "acc.…", "skill.…") hoặc bước (bài hát "song:…", mức bài tập), tên hiển thị,
  lời dặn, hạn tuỳ chọn. Xong = `lessons[mã]` có hoặc `best[mã] ≥ 80 %`.
- **Máy chủ**: `account/classes.rs`, migration 8 (`classes`, `class_members`, `class_assignments`, xoá tài khoản xoá
  dây chuyền), `/api/classes…`, `/api/me/assignments`, xuất dữ liệu có `classes`. CORS thêm `PATCH` (trước đó
  `PATCH /api/me` từ app Tauri cũng bị chặn). 4 test đơn vị + 5 test tích hợp (`tests/classes.rs`).
- **App**: tab **Lớp học** (`ui/library/ClassesPage.tsx`): bài được giao (trạng thái theo tiến độ trên máy, hạn, nút Học
  → trang bài học / chơi bài hát), vào / rời lớp, mở lớp; trang một lớp: mã (bấm để chép), đổi mã, lưu trữ, xoá, giao
  bài (chọn bài học theo khoá / bài hát), bảng học sinh. Trang chủ hiện tối đa 3 bài được giao chưa xong.
- Kiểm chứng: E2E với piem-server chạy ở máy (Edge headless, hai tài khoản): giáo viên Free bị chặn → cấp Pro → mở lớp →
  học sinh Free vào bằng mã chữ thường → giao "Ngôi sao lấp lánh" → bảng học sinh 0/1 → trang chủ học sinh hiện bài.
- Chưa có: gói giáo dục (giáo viên mua suất Pro cho học sinh); thông báo khi có bài mới; tài khoản dưới 16 tuổi (cần
  phụ huynh đồng ý — xem Phần 1); bảng học sinh đọc lại toàn bộ tiến độ mỗi lần mở (60 học sinh ≈ tới 60 MB JSON) —
  nên lưu tóm tắt sẵn khi lớp lớn.

### Nội dung học qua CMS Strapi/PostgreSQL, bảo vệ nội dung Pro (2026-11-22)

- **Nội dung thành dữ liệu**: khoá Solo / Đệm hát và 25 bài hát chuyển khỏi code sang `content/` (mỗi khoá một tệp, mỗi
  bài hát một tệp; `content/README.md` cho người soạn). Khoá Luyện kỹ năng vẫn sinh từ `levels.ts`. Mã bài / bài hát giữ
  nguyên → tiến độ cũ không mất.
- **Bản phát hành** (`web/src/content/build.ts`): **mục lục công khai** (tên, tóm tắt, mục tiêu, kỹ năng, mã hoạt động,
  thời lượng, hợp âm dùng trong bài — đủ để liệt kê, tính tiến độ, hiện ổ khoá) + **gói thân bài** (mỗi chương một gói:
  lý thuyết, mẹo, lời dặn; mỗi bài hát một gói: nốt nhạc). 39 gói, 23 gói Pro. App đóng sẵn `bundled.json` = mục lục +
  gói miễn phí (74 KB); **gói Pro không bao giờ nằm trong bản build**.
- **Kho nội dung ở app** (`web/src/content/store.ts`): mục lục / gói đóng sẵn → IndexedDB → máy chủ. Mục lục mới về thì
  tải lại nền các gói đã có mà đổi sha; gói chưa có tải khi mở bài / bấm học (`ensure`). Bài Pro chưa có quyền: lý thuyết
  hiện ổ khoá + "Mở khoá"; bài hát Pro: bảng nâng cấp. Cài đặt → Nội dung bài học: phiên bản, gói đã tải, kiểm tra cập
  nhật, xoá gói đã tải (giữ tiến độ). `songs.ts` tách thành `songDsl.ts` (cú pháp, MusicXML) + thư viện; `SongMeta`
  (mục lục) / `SongDef` (có nốt); tầng Tutor tính từ mục lục (`tierOutline`).
- **Máy chủ** (`apps/server/src/account/content.rs`, `license.rs`): `GET /api/content/catalog` (ETag / 304),
  `GET /api/content/packs/{id}` (gói Pro: 401 chưa đăng nhập, 403 không có quyền; `Cache-Control: private`),
  `PUT /api/content/publish` (Bearer `PIEM_CONTENT_TOKEN`, kiểm mục lục ↔ gói, ghi `release.json` + giữ bản trước);
  bảng `entitlements` (migration 2), `GET /api/license`, `POST /api/license/trial`, lệnh `piem-server grant <email>
  <pro|free> [ngày]`. 4 test tích hợp mới (phát hành, 401 / 403, dùng thử một lần, hết hạn, cấp / thu hồi, bản xem trước).
- **CMS = Strapi 5.63.0 + PostgreSQL** (17 khi thử ở máy dev; trên máy chủ dùng lại `postgres:16-alpine` đã có sẵn — 2026-11-22) (`cms/strapi/`, `scripts/cms-strapi.mjs`, service `cms` + `cms-db` trong
  `deploy/pi/compose.yml`). Directus đã bỏ: từ 12.0 nó khoá quyền theo dòng và số tài khoản sau license key, còn bản
  11.17.4 thì hết đường vá. Strapi MIT, quyền "is creator" miễn phí, không giới hạn tài khoản.
  - Schema dạng code: 4 collection (`courses`, `units`, `lessons`, `songs`; chữ hai ngôn ngữ = cặp trường `_vi` / `_en`),
    component lặp `lesson.objective` / `lesson.theory-card` / `lesson.activity`. Bài học và bài hát bật bản nháp: sửa bài
    đã xuất bản chỉ tạo bản nháp, không lọt ra bản phát hành cho tới khi biên tập viên bấm Xuất bản.
  - `cms:setup` dựng vai trò **PiEm · Biên tập** (toàn quyền, duyệt) và **PiEm · Giáo viên** (đọc khoá / chương; tạo bài;
    chỉ sửa / xoá bài của mình khi chưa xuất bản; đặt `Trạng thái soạn = cho_duyet`; không tự xuất bản), cộng nhãn tiếng
    Việt cho màn hình soạn. Chạy lại được.
  - `cms:seed` nạp `content/`; `cms:pull` kéo bài **đã xuất bản** về; `validate` kiểm tra bằng chính code của app (bài hát
    đủ phách, hợp âm, mọi kiểu đệm hợp nhịp, mọi tầng Tutor, mã hoạt động tồn tại, id không trùng, chữ có tiếng Việt,
    chương miễn phí không dùng bài Pro); `release` = pull + validate + build + gửi lên máy chủ — có lỗi thì dừng, không
    ghi `content/`, không gửi.
  - PostgreSQL `jsonb` tự sắp lại thứ tự key bên trong sơ đồ (`kind`, `from`, `marks`…), nên `cms.mjs` chuẩn hoá JSON
    (sắp xếp key mọi object, mảng giữ nguyên thứ tự) trước khi ghi `content/`. Lần pull thứ hai khớp từng byte.
  - Middleware `global::forbidden` đổi `ForbiddenError` / `PolicyError` của Content Manager từ 500 thành **403**; dữ liệu
    không bị ghi khi bị chặn. Super Admin đầu tiên tạo từ `CMS_ADMIN_EMAIL` / `CMS_ADMIN_PASSWORD` lúc bootstrap, nên trang
    đăng ký admin không bị lộ khi CMS ra Internet.
- **Nguyên nhân Content Manager kẹt `Loading content`** (đã cô lập theo từng tầng trên PostgreSQL sạch, cùng script
  Playwright):
  - Strapi vanilla 5.63 (không schema) mở Content Manager trong 5 giây (`aria-busy = null`).
  - Thêm 1 collection, rồi đủ 4 collection + quan hệ, rồi component lặp: đều mở trong 5 giây.
  - Bản cũ treo vì cây dependency trộn phiên bản (`@strapi/strapi` 5.61 kéo `@strapi/core` 5.63, plugin 5.61) cộng với
    SQLite: `path.join()` ghép `/data/data.db` thành `/opt/app/data/data.db` nên container không ghi được volume.
  - Bản cuối (`piem-cms:latest`, PostgreSQL, đủ schema): danh sách 50 dòng, trang sửa bài mở được, nhãn tiếng Việt đúng
    (`Mã`, `Trạng thái soạn`, `Tên (tiếng Việt)`…). Hai 404 còn lại là request tuỳ chọn của Strapi (AI localization job,
    preview URL) — không cài plugin AI và không cấu hình preview, không ảnh hưởng soạn bài.
- Kiểm chứng trên image production + PostgreSQL sạch: `cms:setup` chạy được, seed 2 khoá / 14 chương / 64 bài học / 25 bài
  hát, pull thứ hai **giống hệt từng byte**, quyền Giáo viên **14/14** (đọc khoá, không tự xuất bản, tạo nháp, ghi người
  soạn, sửa bài của mình, gửi duyệt, không xuất bản, 403 khi sửa / xoá bài người khác và dữ liệu không đổi, không sửa
  chương, biên tập viên xuất bản được, sửa của giáo viên không lọt vào bản đã xuất bản).
- **Phát hành khi bấm Xuất bản** (2026-11-22, người dùng chốt "chỉ đẩy lên máy chủ"): service `cms-release`
  (`scripts/cms-release-hook.mjs`, `deploy/pi/cms-release.Dockerfile`) nhận webhook Xuất bản / Gỡ xuất bản / Xoá của
  Strapi (bí mật `x-piem-hook`, `cms:setup` đăng ký khi có `CMS_RELEASE_HOOK_URL` + `CMS_RELEASE_HOOK_SECRET`), gom các
  lần bấm trong 20 giây rồi chạy `cms.mjs release`; lỗi kiểm tra → không gửi, server giữ bản cũ; `GET /status` xem lượt
  gần nhất. `content/` trong repo không tự cập nhật (chạy `cms:pull` tay). Chưa thử với Strapi thật trên Pi.
- Chưa có: giáo viên đăng ký dạy online (tài khoản giáo viên PiEm gắn với user Strapi); media (video, giọng hát) + dọn dẹp theo dung
  lượng — để phase sau; thanh toán (L3 / L4) ghi vào bảng `entitlements`. PiEm server vẫn dùng SQLite riêng trong
  `piem-data`; PostgreSQL chỉ dành cho CMS.

## Kế hoạch: bài học cho người mới (một phần đã làm — xem mục trên)

### Mục tiêu

Người chưa biết gì sau ~4–6 tuần (10–15 phút/ngày) sẽ: tìm đúng mọi phím trắng / đen theo tên, đọc được nốt trên khoá
Sol và khoá Fa quanh Đô giữa, giữ nhịp 4/4 với nốt tròn / trắng / đen, chơi được vài bài ngắn hai tay ở thế 5 ngón.
Học bằng mọi cách nhập đang có: chạm màn hình, bàn phím máy tính, đàn MIDI, **micro** (bài học luôn biết trước nốt
cần nghe → đúng trường hợp bộ nghe chính xác nhất).

Nguyên tắc: mỗi bài một ý mới, ngắn (3–5 phút); luôn "xem → làm theo chậm → tự làm"; phản hồi ngay trên phím 3D;
ôn lại đúng những nốt hay sai; chỉ dùng giai điệu thuộc phạm vi công cộng.

### Quy ước tên nốt

- Hiện cả hai: **Đô Rê Mi Fa Sol La Si** (cách gọi quen ở Việt Nam) và **C D E F G A B** kèm số quãng tám (C4 = Đô giữa,
  phím Đô thứ 4 từ trái trên đàn 88 phím). Cài đặt chọn: Đô-Rê-Mi / C-D-E / cả hai / ẩn.
- Phím đen: Đô thăng = Rê giáng (C♯ / D♭) — giới thiệu ở chương 5, trước đó chỉ phím trắng.

### Giáo trình

| Chương | Nội dung | Dạng bài |
|---|---|---|
| 0. Làm quen | Tư thế, số ngón 1–5 (ngón cái = 1) hai tay; nhóm 2 và 3 phím đen; tìm mọi phím Đô (bên trái nhóm 2 phím đen); Đô giữa | Giới thiệu, Tìm phím (chỉ Đô) |
| 1. Thế Đô giữa | Tay phải Đô–Sol (C4–G4) ngón 1–5; tay trái Đô–Sol (C3–G3) ngón 5–1; tên 5 nốt | Tìm phím, Luyện ngón (đi lên / xuống, nhảy quãng), bài 5 nốt |
| 2. Đọc khuông | Khuông nhạc, khoá Sol / khoá Fa, Đô giữa trên dòng kẻ phụ, nốt trên dòng / trong khe, đi bậc và nhảy bậc | Đọc nốt (thẻ khuông 1 nốt → bấm phím), đọc chuỗi ngắn |
| 3. Nhịp | Phách, nhịp 4/4; nốt tròn / trắng / đen, dấu lặng; đếm "1-2-3-4" với gõ nhịp | Gõ nhịp (bấm phím bất kỳ đúng phách), bài có trường độ |
| 4. Bài đầu tiên | Giai điệu 5 nốt tay phải, rồi tay trái giữ nốt dài, rồi hai tay | Bài hát: Nghe → Chờ phím → Luyện tập 60 % → 100 % |
| 5. Mở rộng | Phím đen, dấu thăng / giáng; thế Sol (G); gam Đô trưởng một quãng tám có luồn ngón cái; hợp âm I–IV–V | Tìm phím (có phím đen), Luyện ngón, bài hát |
| 6. Toàn bàn phím | Tên nốt ở mọi quãng tám (C1–C7), nhảy quãng tám, nốt dòng kẻ phụ | Tìm phím / Đọc nốt toàn dải, ôn tập |

Bài hát (phạm vi công cộng, dựng lại bằng DSL bên dưới): Ode to Joy (Beethoven), Twinkle Twinkle / Ah vous dirai-je
maman, Mary Had a Little Lamb, Au clair de la lune, Jingle Bells (điệp khúc), Happy Birthday, Minuet in G (đoạn đầu).

### Dạng bài tập

1. **Giới thiệu**: vài dòng chữ + phím 3D sáng theo nội dung (vd. tất cả phím Đô nhấp nháy), camera thu vào vùng phím
   liên quan (dùng framing của CameraRig), bàn tay ảo đặt đúng thế tay.
2. **Tìm phím** (note finder): hiện tên ("Rê", "E4", "Fa thăng") → bấm đúng phím. Không tính thời gian chuẩn, chỉ đúng / sai
   + thời gian phản ứng. Sai thì phím đúng sáng lên. Mức: chỉ trong thế tay → một quãng tám → toàn dải; có / không nhãn trên phím.
3. **Đọc nốt** (thẻ khuông): một nốt (rồi 2–4 nốt) vẽ trên khuông (SVG riêng, nhẹ hơn OSMD) → bấm phím. Sau khi đúng hiện
   tên + phím để nối "hình trên khuông ↔ vị trí trên đàn".
4. **Luyện ngón**: mẫu 5 ngón (1-2-3-4-5-4-3-2-1, 1-3-5-3-1…) chạy qua PracticeController sẵn có, Chờ phím trước, rồi
   Luyện tập theo gõ nhịp; số ngón hiện trên bàn tay ảo và trên khuông.
5. **Gõ nhịp**: mẫu trường độ trên một phím (hoặc phím bất kỳ) theo máy đếm nhịp; chấm lệch thời gian như chế độ Luyện tập.
6. **Bài hát**: bài đầy đủ qua luồng sẵn có — Nghe (xem mẫu) → Chờ phím → Luyện tập ở 60 % → 80 % → 100 %; tay kia
   app tự phát.

### Cấu trúc một bài học

```
Giới thiệu → Xem mẫu (Nghe) → Làm theo (Chờ phím) → Kiểm tra (Luyện tập hoặc bài Tìm phím / Đọc nốt có chấm)
→ Kết quả: 1–3 sao (độ chính xác ≥ 80 / 90 / 97 %), mở khoá bài sau ở 1 sao
```

Mỗi bước có nút làm lại / bỏ qua; kết quả dùng ResultsCard sẵn có (thêm sao + "nốt hay sai").

### Ôn tập và tiến độ

- Theo dõi từng nốt × dạng (tìm phím / đọc khoá Sol / đọc khoá Fa): số lần đúng / sai, thời gian phản ứng trung bình.
- Ôn lặp lại ngắt quãng kiểu hộp Leitner: nốt sai về hộp 1 (hỏi lại ngay trong buổi), đúng nhanh lên hộp cao (hỏi thưa dần).
  Bài "Ôn hôm nay" trộn nốt đến hạn với nốt mới của chương đang học.
- Lưu cục bộ (`localStorage` `piem.learn`: bài đã xong + sao, thống kê nốt, chuỗi ngày học, mục tiêu phút/ngày).
  Xuất / nhập JSON để chuyển máy (đồng bộ tài khoản để sau).

### Trong app

- Nút **Học** cạnh Mở bài → màn hình bản đồ bài học (chương → bài, sao, khoá / mở), "Tiếp tục" và "Ôn hôm nay".
- Khi đang học: thanh bài học trên cùng (tên bài, bước 2/4, lời hướng dẫn ngắn, nút Thoát); thẻ Tìm phím / Đọc nốt nổi
  trên đàn 3D; dùng lại panel bản nhạc, minimap piano roll, gõ nhịp, bàn tay ảo. Bố cục điện thoại ngang / dọc như hiện tại.
- **Nhãn tên nốt trên phím 3D** (cũng dùng ngoài bài học): chữ ở đầu phím trắng (CanvasTexture / sprite), phím đen chỉ
  khi đã học tới chương 5; tuỳ chọn chỉ hiện ở Đô / ở vùng đang học / tất cả.

### Kiến trúc

```
web/src/learn/
  notes.ts          tên nốt (Đô Rê Mi / C4…), phím đen, vị trí trên khuông (bậc so với dòng giữa)
  dsl.ts            "C4q1 D4q2 E4h3 | ..." → Song (trường độ, ngón, tay, ô nhịp) → songToMusicXml để vẽ bản nhạc
  curriculum.ts     chương / bài / bước dạng dữ liệu (TS, có kiểu) — không cần server
  LessonController  máy trạng thái các bước; điều khiển Player / PracticeController / camera / nhãn phím
  drills/           NoteFinder, NoteReader, RhythmTap: sinh câu hỏi (từ bộ lập lịch ôn), chấm, báo kết quả
  progress.ts       lưu tiến độ + lập lịch Leitner
ui/learn/           LessonMap, LessonBar, DrillCard, StaffCard (SVG), StarResult
scene/KeyLabels.ts  nhãn tên nốt trên phím
```

Đầu vào đi qua InputRouter như hiện tại (thêm một "người nghe" cho drill); micro nhận gợi ý nốt từ drill đang hỏi
(mở rộng micHints). Không cần sửa Rust trừ khi muốn chuyển DSL / lập lịch xuống piano-core để test chung.

### Lộ trình

1. **P1 — Vị trí nốt** — **xong (2026-11-21)**: `learn/notes.ts` (tên Đô Rê Mi / C4, phím đen ♯ / ♭), `scene/KeyLabels.ts`
   (nhãn trên phím 3D, lún theo phím, mờ theo vùng tập trung), `learn/NoteFinder.ts` + `ui/NoteFinderPanel.tsx` (nút **Học**
   → 6 mức Tìm phím; sai → hiện tên phím vừa bấm, sai 2 lần / Gợi ý → phím đúng sáng; đúng tên sai quãng tám báo riêng;
   nốt hay sai / chậm được hỏi nhiều hơn; kết quả + kỷ lục, lưu `piem.learn.finder`), Cài đặt → **Tên nốt** (kiểu gọi
   tên + nhãn: tắt / phím Đô / phím trắng / tất cả). Khi chơi: dừng bài, chế độ Nghe, camera ~3 quãng tám quanh vùng hỏi,
   ẩn bàn tay ảo, micro chỉ chờ phím đang hỏi; thoát trả lại như cũ. Kiểm thử E2E (Edge): trả lời đúng / sai / sai quãng
   tám / gợi ý / bỏ qua, kết quả, thoát; bố cục máy tính, điện thoại ngang / dọc.
2. **P2 — Khung bài học**: DSL → Song, curriculum dạng dữ liệu, LessonController (giới thiệu → xem → chờ phím → kiểm
   tra, sao), bản đồ bài học, lưu tiến độ; nội dung chương 0–1.
3. **P3 — Đọc nốt và nhịp**: StaffCard SVG, trò Đọc nốt (khoá Sol, khoá Fa), Gõ nhịp; chương 2–3.
4. **P4 — Bài hát**: chương 4–5 (bài phạm vi công cộng có ngón, hai tay, phím đen, gam Đô trưởng, hợp âm I–IV–V).
5. **P5 — Ôn tập**: Leitner, "Ôn hôm nay", chuỗi ngày học, mục tiêu phút / ngày, xuất / nhập tiến độ; chương 6.

### Kiểm chứng

- Test đơn vị: DSL (trường độ, ô nhịp, ngón, tay), tên nốt / vị trí khuông mọi phím, lập lịch Leitner, chấm sao.
- E2E qua `window.__piem` (bản dev): chạy hết một bài bằng sự kiện phím giả, bằng `midiInject` và bằng micro giả (WAV)
  như bài thử micro; chụp màn hình bố cục bài học ở máy tính / điện thoại ngang / dọc.
- Thử với người mới thật: 2–3 người học chương 0–2, ghi chỗ bị kẹt để chỉnh nội dung.

### Câu hỏi mở

- Thứ tự giới thiệu khuông nhạc: ngay chương 1 (song song với vị trí phím) hay sau khi quen thế tay như hiện tại?
- Có cần chế độ cho trẻ em (chữ to, ít chữ, hình minh hoạ) không?
- Đồng bộ tiến độ giữa máy tính và điện thoại (cần tài khoản / máy chủ) — để sau P5?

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

## Kế hoạch: thiết bị nốt rơi (phần cứng, chưa làm — lập 2026-11-23)

### Mục tiêu

Sản phẩm **để bán**: một **thanh màn LED thấp đặt ngay sau bàn phím**, nốt **rơi xuống đúng phím** — hàng điểm ảnh dưới cùng
nằm sát mép sau phím, nên nốt chạm đáy là chạm đúng phím cần bấm. (Màn đặt cao trên giá nhạc thì phải dóng mắt từ màn xuống
phím, mất ý nghĩa — đã bỏ hướng đó.) Màu theo tay (phải / trái), độ dài thanh = trường độ, chớp xanh / đỏ ngay tại phím khi
bấm đúng / sai. Không cần dải LED riêng: hàng dưới cùng của màn làm luôn việc "sáng phím cần bấm".

Nối với app PiEm qua **Bluetooth MIDI**, chạy với app **desktop** (Windows / macOS) và **Android**. Đàn vẫn nối app như cũ
(USB / BLE); thiết bị là thiết bị MIDI thứ hai, chỉ **nhận** lệnh từ app.

### Phần cứng (bản mẫu → sản phẩm)

| Khối | Chọn | Ghi chú |
|---|---|---|
| Vi điều khiển | **ESP32-S3** (module **ESP32-S3-WROOM-1**, có PSRAM) | BLE 5 (peripheral BLE MIDI), DMA cho màn HUB75, USB-OTG (USB-MIDI dự phòng + nạp firmware). Dùng **module đã chứng nhận RF** để giảm việc chứng nhận |
| Màn | Tấm **HUB75 P2.5 64 × 32** (**160 × 80 mm**, quét 1/16, chip ICN2037 phổ biến) | Rộng 160 mm ≈ **đúng 1 quãng tám** (7 phím trắng × 23,5 mm = 164,5 mm) → phím trắng ≈ 9 px, phím đen ≈ 5 px. Cao 8 cm, 32 hàng. Không cắt được tấm HUB75 (mạch quét chung cả tấm) → chọn tấm thấp sẵn |
| Nguồn | Adapter **5 V 10 A đã chứng nhận** (DC jack) | Mỗi tấm tối đa ~2,5–3,5 A khi trắng toàn bộ → 8 tấm > 20 A; nốt rơi thưa nên thực tế < 3 A. Firmware **giới hạn dòng** (độ sáng × số điểm sáng) là bắt buộc |
| Vỏ / gá | Nhôm định hình thấp + tấm khuếch tán tối màu; **đặt trên gờ / nỉ sau phím, dưới nắp đàn**, nghiêng về phía người chơi ~15–30° | Đáy màn sát mép sau phím; chỉnh được nghiêng và lệch trái / phải; không chạm phím, không cản nắp đàn |

**Bố cục 32 hàng**: 2 hàng dưới = **vạch phím** (sáng cột phím đúng lúc phải bấm, chớp xanh / đỏ khi bấm), 30 hàng trên =
vùng rơi. Màn chỉ cao 8 cm nên dùng **thang thời gian phi tuyến**: gần đáy giãn (vd. 0,5 s cuối chiếm 12 hàng — canh nhịp
chính xác), xa đáy nén (0,5–2,5 s chiếm 18 hàng — vẫn nhìn trước được ~2–3 s). Có tuỳ chọn thang tuyến tính.

**Chỗ trống sau phím khác nhau theo đàn**: cần đo khoảng từ mặt phím tới nắp đàn / giá nhạc và độ sâu gờ sau phím (HP508 —
xem Câu hỏi mở). Thiếu chỗ cho 8 cm → tìm tấm thấp hơn (~5–6 cm) hoặc nghiêng nhiều hơn.

### Tháo lắp và đảo chiều trái ↔ phải

Thanh **tháo rời được và lắp theo chiều nào cũng chạy** (dây nguồn ra trái hay phải tuỳ chỗ ổ cắm).

- **Cơ khí**: gá đối xứng, các module nối bằng **đầu nối cắm rút có khoá** (xem "Module theo cỡ đàn"). Tín hiệu HUB75 có
  chiều (vào → ra) nên đổi phía dây nguồn bằng cách **xoay cả thanh 180°**; firmware tự đảo hình. Mạch in H4 có thể làm bus
  hai chiều nếu cần cắm bộ điều khiển ở đầu kia.
- **Đảo hình**: **lật ngang** (trái ↔ phải), **xoay 180°** (đảo cả ngang lẫn dọc — không thì nốt rơi ngược lên), **lật
  dọc** (gá treo ngược, hiếm). Firmware ánh xạ toạ độ khi vẽ.
- **Tự nhận chiều**: **cảm biến gia tốc** nhỏ (LIS3DH) → biết đang xoay 180°; **căn chỉnh hai điểm trong app** (bấm phím
  thấp nhất rồi cao nhất) tự suy ra chiều ngang. Vẫn có công tắc chỉnh tay trong Cài đặt.
- Thiết bị nhớ cấu hình theo **mã đàn** (tên thiết bị MIDI đầu vào); đổi đàn / đổi chiều → app gợi ý căn chỉnh lại (30 s).

### Module theo cỡ đàn (61 / 76 / 88 phím)

**1 module = 2 tấm = 2 quãng tám** (320 mm, 128 × 32 px) + đầu nối; ghép nối tiếp, tháo lắp được.

| Đàn | Âm vực thường gặp | Bề rộng phím | Module (tấm) | Chiều dài thanh | Điểm ảnh |
|---|---|---|---|---|---|
| 61 phím | C2–C7 (MIDI 36–96), 36 phím trắng | ≈ 846 mm | 3 (6) | 960 mm | 384 × 32 |
| 76 phím | E1–G7 (MIDI 28–103), 45 phím trắng | ≈ 1058 mm | 4 (8) | 1280 mm | 512 × 32 |
| 88 phím | A0–C8 (MIDI 21–108), 52 phím trắng | ≈ 1222 mm | 4 (8) | 1280 mm | 512 × 32 |

- Thanh dài hơn bàn phím một chút → căn chỉnh hai điểm tính lại pixel / phím và độ lệch, phần thừa hai đầu để tối. Đàn 61
  phím **mini** cũng chạy nhờ căn chỉnh.
- **Ghép module**: thanh nhôm từng đoạn + bản nối (chốt + vít tay, không cần dụng cụ); đầu nối có khoá mang nguồn 5 V + dữ
  liệu HUB75 + **chân nhận diện**; module cuối lắp **nắp chặn**.
- **Tự đếm module**: HUB75 không đọc ngược được → chân nhận diện mỗi module; bộ điều khiển đếm khi bật / cắm / rút, đặt độ
  dài chuỗi, báo app (SysEx thông tin) → gợi ý căn chỉnh lại.
- **Bộ điều khiển** (ESP32-S3 + nguồn) nằm trong **module đầu**; module mở rộng chỉ có 2 tấm + đầu nối (rẻ).
- **Âm vực bài vượt cỡ đàn**: nốt ngoài âm vực hiện **mũi tên ở mép**; app gợi ý **dịch quãng tám** khi bài không vừa 61 phím.
- **Bán theo bộ**: **Bộ 61 phím** (3 module) + **Module mở rộng** (+1 → 76 / 88 phím).

### Giao thức app ↔ thiết bị (trên MIDI, BLE hoặc USB)

Thiết bị **tự vẽ**; app chỉ gửi sự kiện, không gửi khung hình (BLE MIDI băng thông thấp).

- **Thời gian nhìn trước `L`** (vd. 2,5 s, đặt qua SysEx). App gửi **note-on lúc `t_bắt_đầu − L`**, **note-off lúc
  `t_kết_thúc − L`**: thiết bị sinh thanh ở đỉnh màn, cho rơi theo thang thời gian (phi tuyến) → đầu thanh chạm vạch phím
  đúng lúc phải bấm; note-off chốt chiều dài thanh. Lịch gửi dùng lại cách của `MidiOutSink` (gửi trước, rút lại khi tua /
  dừng). Timestamp 13 bit của gói BLE MIDI dùng để khử dao động khoảng kết nối.
- **Kênh**: 1 = tay phải, 2 = tay trái (màu riêng), 3 = bấm đúng (chớp xanh), 4 = bấm sai (chớp đỏ) — app biết đúng / sai từ
  đầu vào của đàn.
- **Dòng thời gian** (MIDI realtime): `Stop` (0xFC) đóng băng nốt đang rơi — chế độ **chờ phím**; `Continue` (0xFB) chạy
  tiếp; tua / đổi tempo / đổi bài → `All Notes Off` (CC123) + gửi lại cửa sổ `L` giây kế tiếp.
- **SysEx cấu hình** (lưu NVS): thời gian nhìn trước, thang thời gian, độ sáng, màu, phím thấp / cao nhất + độ lệch căn
  chỉnh, **chiều lắp** (kèm cờ "tự nhận"), mẫu thử; thiết bị **báo lên** khi cảm biến thấy đổi chiều; **SysEx thông tin**:
  phiên bản firmware, số module / kích thước màn. Bán sản phẩm cần **mã nhà sản xuất MIDI** riêng (MMA / AMEI, có phí);
  bản mẫu dùng `0x7D`.
- Không phụ thuộc app PiEm: nhận MIDI thường thì chỉ sáng vạch phím theo nốt đang kêu (chế độ "chỉ phím"), tiện thử với DAW.

### Firmware

- **ESP-IDF** + **NimBLE** (peripheral BLE MIDI chuẩn: service `03B80E5A-…`, characteristic `7772E5DB-…`), **TinyUSB**
  USB-MIDI (cùng bộ giải mã). Vòng vẽ 60–120 fps, đồng hồ đơn điệu, giới hạn dòng, **độ sáng mặc định thấp** (màn sát tay /
  mắt, tấm P2.5 rất sáng), tắt hết khi mất kết nối.
- **Cập nhật firmware qua app** (OTA qua BLE, chữ ký + phân vùng A/B, tự quay về bản cũ nếu lỗi) — bắt buộc khi bán.
- Firmware kiểm tra xuất xưởng: mẫu thử từng điểm ảnh, in mã thiết bị.
- Giấy phép thư viện: chỉ MIT / BSD / Apache (ESP-IDF, NimBLE: Apache-2.0; thư viện DMA HUB75 cho ESP32 — **kiểm tra license
  trước khi dùng**), như chính sách `scripts/licenses.mjs`.

### Phía app

- Cần trước: **W1–W3** của kế hoạch kết nối không dây (bộ mã hoá BLE MIDI, `btleplug` trên desktop, plugin Kotlin trên
  Android) — dùng chung, không làm BLE riêng.
- **`LightSink`** (cạnh `MidiOutSink`): gửi note-on/off sớm `L` giây theo tay, Stop / Continue theo chờ phím, phản hồi đúng /
  sai từ `PracticeController`.
- **Cài đặt → Thiết bị nốt rơi**: quét / kết nối / tự nối lại, thời gian nhìn trước, thang thời gian, độ sáng, màu theo tay,
  **căn chỉnh** (bấm phím thấp nhất và cao nhất → vạch sáng ngay dưới phím đó, tự suy ra chiều; chỉnh lệch bằng mũi tên),
  **chiều lắp** (tự nhận / chỉnh tay), mẫu thử (mũi tên chạy từ phím thấp → cao), cập nhật firmware.
- `MidiService` hiện chỉ có **một** output → tách output "đèn" khỏi output "phát bài ra đàn".

### Sản phẩm để bán — việc ngoài kỹ thuật

- **Chứng nhận**: thiết bị vô tuyến bán ở Việt Nam cần chứng nhận / công bố hợp quy (Bộ TT&TT); nước ngoài: FCC / CE (RED)…
  Module đã chứng nhận giảm phần RF nhưng **sản phẩm hoàn chỉnh vẫn phải thử** EMC / an toàn — hỏi đơn vị thử nghiệm.
- **Bluetooth SIG**: khai báo sản phẩm (có phí, dùng lại chứng nhận của module). **MIDI**: mã nhà sản xuất SysEx.
- Nguồn: adapter đã chứng nhận, cầu chì / bảo vệ ngược cực, tản nhiệt; hướng dẫn an toàn.
- Giá: tấm P2.5 64 × 32 khoảng $6–14 / tấm (AliExpress) → 8 tấm ≈ 1,2–2,8 triệu đ; cộng ESP32-S3, nguồn, nhôm, đầu nối.
  Tên sản phẩm, bảo hành, kênh bán, giá bán mục tiêu: chưa chốt.

### Lộ trình

| Giai đoạn | Nội dung | Kiểm chứng |
|---|---|---|
| **H0. Bản mẫu 1 module** | ESP32-S3 + **2 tấm P2.5 64 × 32** (2 quãng tám) đặt ngay sau phím HP508; firmware nhận **USB-MIDI** trước (app desktop / Chrome đã gửi được MIDI); vẽ nốt rơi + vạch phím, thang thời gian phi tuyến; đảo hình | Đo chỗ trống sau phím HP508; nốt chạm vạch đúng lúc nghe tiếng (lệch ≤ 1 khung hình); **từ chỗ ngồi nhìn được cả vùng rơi** (tay không che, không chói); thử thang phi tuyến vs tuyến tính; đo fps, dòng; xoay 180° → nốt vẫn rơi xuống phím |
| **H1. App: `LightSink` + cài đặt** | Gửi sớm `L` giây, chờ phím (Stop / Continue), phản hồi đúng / sai, căn chỉnh, tách output đèn / đàn | E2E với bản mẫu qua USB: chờ phím đóng băng nốt, tua không kẹt nốt, đổi tempo |
| **H2. Bluetooth** | Firmware BLE MIDI peripheral; app **W1–W3** (desktop + Android) | Desktop và Android nối BLE; đo độ trễ / dao động BLE so với USB; rớt sóng → tắt hết đèn, tự nối lại |
| **H3. Bản mẫu đủ kích thước** | 4 module (8 tấm) + nguồn 10 A + gá nhôm đối xứng, đầu nối có chân nhận diện, cảm biến gia tốc, trên HP508; thử thêm đàn 61 phím | Tập trọn một bài; người mới thử 2–3 buổi; nhiệt / dòng sau 1 giờ; xoay 180° → tự nhận chiều hoặc căn chỉnh lại ≤ 30 s; **rút 1 module** lắp lên đàn 61 phím → tự đếm 3 module, căn chỉnh lại, mũi tên mép + gợi ý dịch quãng tám |
| **H4. Kỹ thuật sản phẩm** | Mạch in riêng (module S3, nguồn, ESD, đầu nối), vỏ thấp, OTA ký số, firmware xuất xưởng | Lô 5–10 bộ chạy ổn định; OTA thành công + quay về khi lỗi |
| **H5. Chứng nhận + lô đầu** | Thử nghiệm hợp quy / EMC, khai báo Bluetooth SIG, mã SysEx MIDI | Có giấy chứng nhận; bán thử |

### Rủi ro

- **Chỗ trống sau phím**: đàn nào cũng khác (nắp đàn, gờ, giá nhạc); 8 cm có thể không vừa → đo nhiều đàn, gá chỉnh nghiêng,
  tìm tấm thấp hơn nếu cần.
- **Góc nhìn / tay che**: màn sát phím nhìn từ trên xuống, tay đặt trên phím có thể che đáy màn → kiểm ở H0; nghiêng màn về
  phía người chơi.
- **Màn 8 cm nhìn trước được ít**: thang phi tuyến bù một phần; người chơi nhanh có thể cần `L` dài hơn → thử với người thật.
- **Độ trễ BLE trên Windows** (15–30 ms): timestamp BLE MIDI + bù độ trễ theo thiết bị; ở ngay vạch phím, lệch nhỏ dễ thấy
  hơn → đo kỹ ở H2.
- **Băng thông HUB75 trên ESP32-S3** ở 512 × 32 (quét 1/16): nhẹ hơn 512 × 64, vẫn chốt độ sâu màu ở H0.
- **Nguồn / nhiệt** sát đàn: giới hạn dòng bắt buộc; độ sáng mặc định thấp.
- **Lắp sai chiều**: mẫu thử chạy từ phím thấp → cao sau mỗi lần căn chỉnh; đầu nối chịu tháo lắp nhiều lần.
- **Chi phí chứng nhận** có thể lớn so với lô nhỏ → hỏi báo giá trước H4.

### Câu hỏi mở

- **Chỗ trống sau phím HP508**: cao từ mặt phím tới mép nắp đàn (khi mở) / giá nhạc, và độ sâu gờ sau phím — quyết định
  dùng tấm 8 cm hay phải tìm loại thấp hơn.
- Giá bán mục tiêu và số lượng lô đầu (mạch in riêng hay board có sẵn)?
- Bán sẵn bộ 88 phím (4 module) hay chỉ bộ 61 + module mở rộng?
- Bán ở Việt Nam trước hay cả nước ngoài (ảnh hưởng chứng nhận)?
- Tên sản phẩm?

## Kế hoạch: AI soát bản nhận dạng PDF (OMR + Claude, đã làm R1–R2 — lập 2026-11-23)

### Trạng thái (2026-11-23)

- **Đã làm**: máy chủ `apps/server/src/ai.rs` — `GET /api/ai/health`, `POST /api/ai/omr-measure` (đăng nhập, chỉ Pro /
  dùng thử, hạn mức `PIEM_AI_MONTHLY` ô / tháng = 403 `ai_quota`, cache theo hash, trừ lượt trước khi gọi và hoàn khi
  lỗi, structured output, kiểm đề xuất: schema, cao độ, bè liền, mỗi bè ≤ độ dài ô, bè dài nhất đủ ô — sai → `unsure`);
  migration 16 (`ai_usage`, `ai_cache`). App: `web/src/score/aiReview.ts` — vị trí ô trên trang tính từ bố cục Audiveris
  trong MusicXML (không cần `.omr`, nên chạy được cả khi desktop nhận dạng trên máy), cắt ảnh từ PDF (pdf.js) / ảnh,
  dựng lại ô từ nốt khi Nhận; màn hình kiểm tra có nút "AI xem ô" ở mỗi cảnh báo và "AI xem ô N" cho ô bấm chọn trên bản
  nhận dạng (cả bài không có cảnh báo), khung kết quả (ảnh ô, kết luận, giải thích, Nhận / Bỏ / Hoàn tác).
- **Kiểm chứng**: `cargo test -p piem-server` (test tích hợp với dịch vụ AI giả: 401 / pro_required / gọi đúng khoá +
  mô hình + ảnh + schema / cache / đề xuất sai → unsure / ai_quota / 529 → ai_busy hoàn lượt / refusal / đầu vào sai);
  E2E Edge headless + Audiveris thật + dịch vụ AI giả trên "We Wish You a Merry Christmas": ảnh cắt đúng ô đã chọn (cả hai
  khuông), Nhận → bản nhận dạng vẽ lại đúng ô mới, Hoàn tác trả lại.
- **Chưa làm**: R0 với Claude thật (độ chính xác, chi phí thật) — cần chạy trên máy chủ sau khi triển khai. Lời bài hát
  trong ô được thay bị bỏ (dựng lại từ nốt). Toạ độ ô dựa vào bố cục Audiveris ghi — file MusicXML khác (không có
  page-layout) thì không có nút AI.


### Mục tiêu

Audiveris vẫn nhận dạng chính; AI là **người soát thứ hai** cho những ô đáng ngờ: nhìn ảnh gốc của ô, so với bản nhận
dạng, **đề xuất** bản sửa kèm giải thích ("ô 12: nốt thứ 3 trên bản in là Fa♯, bản nhận dạng thiếu dấu thăng"). Người
dùng bấm Nhận / Bỏ trên màn hình kiểm tra — không bao giờ tự áp dụng. Bắt được cả lỗi không vi phạm luật nào (sai cao
độ, thiếu dấu hoá, sai trường độ mà ô vẫn đủ phách).

### Đã chốt

- **Base URL, khoá API, mô hình đều nằm trên máy chủ** (`apps/server`, biến môi trường trong `.env` của máy chủ nhà:
  `ANTHROPIC_BASE_URL` — mặc định `https://api.anthropic.com`, `ANTHROPIC_API_KEY`, `PIEM_AI_MODEL` — mặc định
  `claude-opus-5-5`); prompt cũng ở máy chủ. App không biết gì về nhà cung cấp, chỉ gọi `/api/omr/{id}/ai-review`.
  Lý do: app web / APK / bộ cài đều bị lấy khoá ra được → lạm dụng tốn tiền, đổi khoá là hỏng mọi bản đã cài, không áp
  được hạn mức; đổi mô hình / prompt / điểm gọi không cần phát hành app. Thiếu khoá → endpoint trả 503 và app ẩn nút AI
  (như `/api/omr/health`). Tuỳ chọn "dùng khoá của bạn" chỉ làm khi có người cần.
- Chỉ gửi **ô đáng ngờ** (từ các luật kiểm tra OMR hiện có), không gửi cả trang.

### Đường xử lý

```
App ──(phiên PiEm)──▶ POST /api/omr/{id}/ai-review { ô… }
  máy chủ: kiểm tài khoản + Pro + hạn mức (bảng ai_review_usage, như omr_usage)
         → mỗi ô: ảnh cắt đúng ô (toạ độ từ dự án .omr của Audiveris) + MusicXML của ô
         → Claude (HTTP thẳng tới /v1/messages — Rust không có SDK chính thức), structured output:
           { verdict: ok | fix | unsure, notes: [{staff, voice, onset, duration, pitch, chord, tie…}], explanation }
         → máy chủ tự dựng lại MusicXML từ JSON (không nhận XML mô hình viết), chạy lại luật kiểm tra
           (đủ phách, tay bấm được) — không qua thì bỏ đề xuất
  App (ReviewScreen): ảnh gốc | bản hiện tại | bản đề xuất → Nhận / Bỏ
```

- Mô hình `claude-opus-5-5` (nỗ lực `medium`/`high` theo loại cảnh báo); phần hướng dẫn cố định + ví dụ (~3–5 nghìn
  token) đặt đầu yêu cầu kèm `cache_control` → các ô cùng bài đọc từ cache. Cache kết quả theo hash (ảnh ô + XML ô).
- Ước lượng (chưa đo): ~0,05–0,08 USD / ô, một bài 5–10 ô đáng ngờ ~0,3–0,8 USD → tính năng Pro, có hạn mức; đặt giới
  hạn chi tiêu workspace trong Anthropic Console làm lưới an toàn.
- Cần đọc thêm toạ độ ô từ dự án `.omr` trong `crates/omr` (MusicXML chỉ có độ rộng ô, không đủ để cắt ảnh).

### Lộ trình

| Giai đoạn | Nội dung | Kiểm chứng |
|---|---|---|
| **R0. Thử** | ~10 PDF thật đã OMR + bản đúng; cắt ô có cảnh báo, gọi Claude bằng script ngoài app (**tốn tiền API — hỏi trước khi chạy**) | Tỉ lệ AI tìm ra lỗi thật / báo nhầm; chi phí thật mỗi ô; quyết định làm tiếp hay không |
| R1. Máy chủ | Toạ độ ô từ `.omr`, cắt ảnh, endpoint + hạn mức + cache, dựng MusicXML từ JSON, chạy lại luật | Test với phản hồi mô hình giả; JSON sai schema / đề xuất không đủ phách → bỏ |
| R2. App | Nút "AI xem ô này" + "AI soát cả bài" trên ReviewScreen, so sánh 3 khung, Nhận / Bỏ, nâng cấp Pro khi hết hạn mức | Duyệt trọn một bài thật; Nhận xong bản nhạc vẽ lại đúng |

### Rủi ro

- **Độ chính xác chưa biết** — khuông piano dày (hợp âm nhiều nốt, nhiều bè, liên ba) dễ đọc sai → R0 trước khi viết code.
- **Quyền riêng tư / bản quyền**: ảnh bản nhạc của người dùng gửi sang Anthropic → ghi trong chính sách riêng tư, người
  dùng chủ động bật.
- Cần mạng + tốn tiền theo lượt; máy chủ nhà mất mạng thì tính năng tạm không dùng được (OMR vẫn chạy).
- Hướng bổ sung về sau: mô hình OMR học sâu làm ý kiến thứ hai (ô hai bên không khớp = đáng ngờ) — kiểm giấy phép trọng số.

## Kế hoạch: tạo bản nhạc từ âm thanh (mp3 → bản nhạc, chưa làm — lập 2026-11-23)

### Mục tiêu

Người dùng chọn một tệp **mp3** (hoặc wav / m4a / ogg / flac), chọn đoạn cần chép, app trả về **bản nhạc piano 2 khuông** mở
thẳng trong **Sáng tác** để nghe, sửa, luyện, xuất MusicXML / PDF như bài OMR. Hai chế độ, vì hai loại tệp người dùng có:

| Chế độ | Đầu vào | Ra | Độ khó |
|---|---|---|---|
| **A. Chép bản piano** | Bản thu piano độc tấu (cover YouTube, bản tự thu) | Nốt đúng như đàn, 2 tay, pedal | Đã giải được khá tốt bằng mô hình học máy (note F1 ~0,9 trên bản thu sạch) |
| **B. Soạn từ bài hát** | Bài hát đủ ban nhạc (giọng hát + nhạc cụ) | **Bản piano đơn giản**: giai điệu tay phải + hợp âm tay trái theo mẫu đệm | Khó hơn nhiều: cần tách nguồn / bắt giai điệu, đoán hợp âm; kết quả là *bản soạn*, không phải bản chép |

Không làm: chép từng nhạc cụ ra tổng phổ nhiều bè, chép trống, nhận lời hát. Nhận micro trực tiếp (`listen`) giữ nguyên — đó là
bộ nghe thời gian thực có gợi ý bản nhạc, không dùng cho chép offline.

Tiêu chí: bản piano 3 phút → bản nhạc trong ≤ 2 phút (máy chủ) / ≤ 1 phút (desktop); chế độ A đạt note F1 (đầu nốt ±50 ms)
≥ 0,85 trên bộ thử; khuông đọc được (đúng nhịp độ ±2 %, đúng vạch nhịp, đúng giọng) mà không cần sửa nhiều; nghe so sánh bản
gốc ↔ bản chép ngay trong app.

### Đường xử lý

```
tệp âm thanh ─ giải mã + cắt đoạn (Web Audio decodeAudioData) ─ mono 16 kHz PCM
  ├─ [B] tách nguồn (Demucs: lấy "piano/other" + "vocals")        chỉ máy chủ / desktop, tuỳ chọn
  ├─ mô hình chép nốt → nốt {onset, offset, midi, velocity} + pedal  (A: mô hình piano; B: giai điệu + bass/hợp âm)
  ├─ dò phách từ âm thanh (độ mạnh khởi âm) + nốt → tempo map, phách mạnh, đoán nhịp 4/4 · 3/4 · 6/8
  ├─ đoán giọng (`notation::key::estimate_key`), tách tay (`hands::split_hands`), lượng tử hoá theo phách
  ├─ [B] giai điệu → tay phải; `harmony.detectChord` theo phách → `chordPattern` → tay trái
  └─ Composition (tick) → `engrave` → MusicXML; kiểm tra chất lượng như OMR → mở trong Sáng tác
```

- **Giải mã ở frontend** bằng `decodeAudioData` (mọi nền tảng đều có, không cần thư viện mp3) → gửi PCM 16 kHz mono đã cắt
  (3 phút ≈ 5,8 MB float32 / 2,9 MB int16) thay vì tệp gốc. Lợi: một đường cho desktop / web / Android, máy chủ không phải
  giải mã định dạng lạ.
- Từ bước "dò phách" trở đi dùng lại gần hết những gì Sáng tác đã có (`tempoEstimate.ts`, `quantize`, `engrave`, `harmony.ts`,
  `estimate_key`, `split_hands`, gán ngón Viterbi). Việc mới thật sự là **mô hình chép nốt** và **dò phách từ âm thanh**.

### Chọn mô hình (chốt ở T0 sau khi đo)

| Ứng viên | Dùng cho | Giấy phép (kiểm lại trước khi dùng) | Ghi chú |
|---|---|---|---|
| **Transkun 2.0** (Yan & Duan) | A, và nhạc đệm của B | MIT, trọng số đi kèm gói PyPI | Piano nhiều nốt cùng lúc, có velocity + pedal; ứng viên chính |
| **Basic Pitch** (Spotify) | B (giai điệu / bass), dự phòng cho A | Apache-2.0 | Rất nhẹ (vài MB), mọi nhạc cụ, có ONNX / TF.js → chạy được **trong trình duyệt / điện thoại** |
| **Demucs (htdemucs, htdemucs_6s)** | B: tách giọng / nhạc đệm | MIT | Nặng (CPU ~0,5–2× thời lượng bài trên máy tốt); chỉ máy chủ / desktop |
| **beat-this** (CPJKU) | Dò phách + phách mạnh từ âm thanh | MIT (kiểm giấy phép trọng số) | Thay cho tự viết dò phách ở T1 nếu đạt; dự phòng: tự viết (xem dưới) |
| ~~Kong et al. (ByteDance) `piano_transcription_inference`~~ | — | **không có tệp LICENSE** | Loại: không rõ giấy phép |
| ~~SheetSage2 (+ MERT-v2)~~ | — | **CC-BY-NC-4.0** | Loại: phi thương mại (app có gói Pro) |
| ~~YourMT3~~ | — | GPL-3.0 | Loại: copyleft |

**Tham khảo: [music_to_playable_piano_score](https://github.com/MoveBricksWorker/music_to_playable_piano_score)** (MIT,
Python, 10/2026) — đúng chế độ B: Demucs → Transkun → SheetSage2 (phách / giọng / hợp âm / giai điệu) → lượng tử hoá → tách tay
→ sửa cho đánh được → MusicXML. Không dùng làm phụ thuộc (Python + gói 16 GB, cần GPU NVIDIA, chặng giai điệu dùng
SheetSage2 phi thương mại), nhưng lấy các bài học đã đo được (chuyển sang Rust / TS, ghi nguồn MIT nếu chép mã):
- **Tách nguồn**: cộng `piano` của `htdemucs_6s` với `other` của `htdemucs` — riêng mô hình 6 nguồn hay đẩy nhạc đệm điệp
  khúc sang `other` (piano tụt ~6 dB).
- **Lượng tử hoá hai lưới** (chẵn 1/16 và liên ba): chọn lưới theo cửa sổ trượt + trễ chuyển, liên ba chỉ nhận khi đủ nhóm
  3 / 6; so chi phí bám lưới phải **chia theo mật độ điểm lưới** (không thì nhiễu bị đọc thành liên ba). **Đã áp
  cho `notation::quantize`** (2026-11-23): Viterbi nhị phân / liên ba theo phách; móc kép lệch ±25 ms: 22 % → 4 % note
  thành liên ba nhầm.
- **Sửa cho đánh được**: một tay ≤ 19 nửa cung (gập quãng 8 / bỏ nốt ngoài), ≤ 5 nốt cùng lúc, bỏ nốt trùng quãng 8; nốt giai
  điệu được giữ, nhưng khi không sửa được thì **phải cảnh báo**, không lặng lẽ bỏ qua. Bản OMR đã có
  cảnh báo "Hợp âm" (một tay > quãng 10 / > 5 nốt cùng lúc, 2026-11-23).
- **Bỏ tiếng giọng lọt vào nhạc đệm** (nốt đệm trùng giai điệu cùng lúc) — chỉ khi giai điệu lấy từ nguồn giọng đã tách, không
  áp cho bài không lời.
- Ô nhịp lấy đà chỉ tạo khi thật có nốt; hoá biểu chọn cách viết đồng âm ≤ 7 dấu; đổi giọng giữa bài phải ghi hoá biểu mới;
  kiểm tra chất lượng trên **MusicXML cuối cùng** (nốt bị vạch nhịp cắt đôi chỉ thấy ở đó).
- Giai điệu (không có SheetSage2): nguồn `vocals` → bắt cao độ một bè (Basic Pitch / pYIN); giọng, hợp âm dùng
  `estimate_key` / `detectChord` sẵn có.

- Chạy mô hình trong Rust bằng **`ort`** (ONNX Runtime, MIT) — cùng một crate cho máy chủ và desktop như `crates/omr`.
  Chuyển mô hình PyTorch → ONNX một lần (script trong `scripts/amt/`), tệp `.onnx` tải về khi cần, không nhét vào bộ cài.
- Không dùng **madmom** (trọng số phi thương mại) hay mô hình CC-BY-NC.
- Thêm giấy phép mô hình vào `scripts/licenses.mjs` + Cài đặt → Thông tin như Salamander.

### Dò phách từ âm thanh

`tempoEstimate.ts` hiện đoán từ thời điểm nốt chơi vào — dùng lại được, nhưng âm thanh cho thêm tín hiệu tốt hơn:
- **Đường cong khởi âm** (spectral flux, đã có FFT trong `listen/fft.rs`) → tự tương quan → ứng viên BPM; kết hợp với
  onset nốt từ mô hình; dò phách động (dynamic programming kiểu Ellis) chịu nhanh / chậm dần.
- **Phách mạnh / nhịp**: đầu ô nhịp nơi có bass / hợp âm đổi + nốt dài; so điểm 4/4 vs 3/4 vs 6/8. Sai là cả khuông lệch
  → dải "Nhịp độ / nhịp đoán được" như Thu tự do: ÷2 / ×2 / gõ BPM / chọn nhịp / **kéo vạch nhịp đầu tiên** (anacrusis).
- Nhạc thu có tempo thả (rubato) → tempo map nhiều đoạn, không ép một BPM.

### Kiểm tra chất lượng (như OMR)

Cảnh báo trong hộp kết quả, bấm vào là nhảy tới ô nhịp: đoạn quá dày (> N nốt / giây, có thể nhận nhầm bồi âm), nốt ngoài
âm vực thường gặp, ô nhịp thiếu / thừa phách sau lượng tử hoá, độ tin của nhịp độ thấp, phần lớn bài không có piano (chế độ
A nhưng tệp là bài hát → gợi ý chuyển chế độ B). Thông báo rõ: "Bản tự chép — nên nghe so sánh và sửa".

### Trong app

- **Mở bài → "Từ âm thanh (mp3)"** cạnh "Từ PDF". Hộp thoại: chọn tệp → dạng sóng + nghe thử + **chọn đoạn** (mặc định cả
  bài, tối đa 10 phút) → chọn chế độ A / B (app đoán sẵn: tỉ lệ năng lượng giọng hát / nhạc cụ) → tiến trình (giai đoạn +
  phần trăm, huỷ được) → kết quả + cảnh báo → **Mở trong Sáng tác** / Luyện ngay / Tải MusicXML.
- Trong Sáng tác, bài tạo từ âm thanh có **bè "Bản gốc"** (âm thanh, chỉ nghe, không sửa): bật / tắt, âm lượng, **nghe bản
  gốc ↔ bản chép** (phím tắt), phát cùng đồng hồ Player theo tempo map → nghe chồng để thấy chỗ sai. Âm thanh gốc chỉ lưu
  **trên máy** (IndexedDB / thư mục app), không đồng bộ, không đi theo link chia sẻ.
- Chỉnh sau khi chép: độ nhạy (bỏ nốt yếu dưới ngưỡng velocity), đơn giản hoá (bỏ nốt trùng quãng 8, gộp nốt rời),
  lượng tử hoá lại theo lưới khác — chạy lại từ kết quả thô đã lưu, không chạy lại mô hình.

### Kiến trúc

```
crates/amt/                     tương tự crates/omr: nạp mô hình ONNX (ort), chia khung có chồng lấp, giải mã đầu ra
                                (ngưỡng onset/frame/offset → nốt, pedal), tách nguồn (B), cache theo hash PCM + phiên bản mô hình
crates/piano-core/src/audio_beat.rs   đường cong khởi âm, ứng viên BPM, dò phách DP, phách mạnh (thuần Rust → test + WASM)
crates/piano-core/src/arrange.rs      [B] giai điệu + hợp âm theo phách → hai tay; dùng chung luật với harmony.ts (hoặc chuyển sang Rust)
apps/server/src/amt_jobs.rs     POST /api/amt (PCM + chế độ) → jobId; GET tiến trình / kết quả / DELETE huỷ — dùng lại khung jobs.rs
apps/desktop/src-tauri          lệnh amt_* chạy cục bộ (tải mô hình lần đầu)
web/src/platform/amt*.ts        AmtService (Tauri / Web) như OmrService
web/src/score/AudioImportDialog.tsx, web/src/compose/fromAudio.ts (nốt thô → Composition), bè "Bản gốc" trong InstrumentRack
```

- Máy chủ nhà là **arm64**: ONNX Runtime có bản arm64; đo tốc độ thật ở T0 (mô hình piano lớn trên CPU ARM có thể chậm hơn
  thời lượng bài). Hàng đợi 1 job chạy cùng lúc, giới hạn độ dài.
- Hạn mức: tính theo **phút âm thanh / tháng** (bảng `amt_usage`, migration mới), Free ít phút, Pro nhiều; cache trúng thì
  không trừ. Hiện ở `GET /api/license` như `omrPages*`.

### Lộ trình

| Giai đoạn | Nội dung | Kiểm chứng |
|---|---|---|
| **T0. Thử mô hình** | Bộ thử: MIDI MAESTRO dựng thành âm thanh bằng mẫu Salamander (+ vang, nhiễu, nén mp3 — có nốt chuẩn), 10 cover piano thật từ mp3, 10 bài hát Việt / pop; chạy Transkun / Basic Pitch / Demucs / beat-this bằng Python ngoài app; đo F1, thời gian trên máy dev (GPU + CPU giới hạn 4 luồng) / máy chủ nhà / điện thoại (Basic Pitch web); kiểm giấy phép trọng số; thử xuất ONNX | Chốt mô hình cho A và B; biết A có chạy kịp trên máy chủ nhà không |
| **T1. Lõi chép A (desktop)** | `crates/amt` + ONNX, giải mã nốt + pedal, `audio_beat`, Composition, lệnh Tauri, hộp thoại tối giản | 10 cover piano: F1 ≥ 0,85, nhịp độ đúng ±2 % ở ≥ 8/10 bài, MusicXML mở đúng trong MuseScore |
| **T2. Máy chủ + web / Android** | `/api/amt`, hàng đợi, cache, hạn mức phút, `AmtService` web; triển khai lên máy chủ nhà | Tải mp3 trên điện thoại → mở được trong Sáng tác; huỷ giữa chừng giết job; vượt hạn mức → 403 + nút nâng cấp |
| **T3. Trải nghiệm** | Chọn đoạn, dạng sóng, bè "Bản gốc" nghe chồng, dải nhịp độ / vạch nhịp đầu, cảnh báo chất lượng, chỉnh độ nhạy / đơn giản hoá | Người dùng thử sửa một bài 2 phút thành bản luyện được trong < 15 phút |
| **T4. Chế độ B** | Demucs (máy chủ / desktop) + giai điệu (Basic Pitch hoặc mô hình giai điệu) + hợp âm theo phách + mẫu đệm | 10 bài hát: giai điệu nhận ra được khi nghe lại (đánh giá bằng tai, 2–3 người), hợp âm đúng ≥ 70 % phách |
| T5. Hoàn thiện | Đa ngôn ngữ, chạy Basic Pitch trong trình duyệt khi máy chủ bận / ngoại tuyến (chất lượng thấp hơn, có ghi rõ), phát hành | Quét chữ tiếng Anh; web ngoại tuyến vẫn ra bản nháp |

T1 làm trên desktop trước vì không phụ thuộc máy chủ và dễ đo; T4 là phần rủi ro nhất nên tách riêng, có thể dừng ở T3.

### Rủi ro

- **Chất lượng bài hát đủ ban nhạc (B)** thấp hơn hẳn bản piano — ghi rõ là "bản soạn đơn giản", không hứa chép đúng.
- **Dò phách / vạch nhịp sai** làm cả khuông khó đọc dù nốt đúng → dải chỉnh tay là bắt buộc, không phải tuỳ chọn.
- **Máy chủ nhà arm64 chậm** với mô hình piano lớn / Demucs → đo ở T0; chậm quá thì giới hạn độ dài, ưu tiên desktop chạy
  cục bộ, hoặc chuyển phần này sang VPS có GPU khi người dùng tăng.
- **Dung lượng mô hình** (tới ~170 MB + Demucs ~80 MB) → tải khi cần, có thanh tiến trình, không vào bộ cài; Android dùng máy chủ.
- **Bản quyền**: người dùng chép bài hát thương mại → bản chép chỉ để dùng cá nhân; ẩn bè "Bản gốc" khỏi đồng bộ / chia sẻ;
  điều khoản sử dụng ghi người dùng chịu trách nhiệm về tệp tải lên; máy chủ không giữ PCM sau khi xong job (chỉ cache kết quả nốt).
- **Giấy phép trọng số mô hình** có thể khác giấy phép mã → kiểm ở T0, không đạt thì tự huấn luyện lại trên MAESTRO (CC BY-NC-SA
  — cũng không dùng thương mại được → khi đó chọn mô hình khác).

### Câu hỏi mở

- Ưu tiên chế độ nào trước: **A (bản piano)** như đề xuất, hay người dùng chủ yếu có mp3 bài hát nên cần **B** sớm?
- Tính năng Free có giới hạn (vd. 3 bài / tháng, ≤ 3 phút) hay chỉ Pro?
- Có chấp nhận chạy trên VPS / dịch vụ có GPU (tốn phí hằng tháng) nếu máy chủ nhà quá chậm?

## Kế hoạch: chế độ Sáng tác cho nhạc sĩ (đã làm E0–E7, chưa phát hành)

### Trạng thái (2026-11-22)

- Đã làm: lõi Rust (`notation::{engrave,quantize}`, `compose`: MusicXML nhiều bè + lời, MIDI vào/ra, nhập MusicXML mọi part, `merge3`), lõi TS (`web/src/compose/`), InstrumentRack + mẫu FluidR3 (CC-BY 3.0) + `renderToWav`, PianoRoll, màn hình Sáng tác, server tài khoản / bài / lịch sử / chia sẻ / mời sửa / tiến độ học, đồng bộ offline-first + gộp 3 chiều, link chia sẻ chỉ xem.
- Kiểm chứng: `cargo test -p piano-core` 116 test, `-p piem-server` 30 test; E2E thật (Edge headless + server dev) 9/9 mục: vẽ / sửa / hoàn tác / phát, thu MIDI + lượng tử hoá (9/9 nốt đúng), nhiều bè + lời → MusicXML / MIDI / WAV / .piem, Luyện bài này, tự lưu, đồng bộ + 409 + bản xung đột, link chỉ xem + tắt link, chế độ cũ không hỏng, bố cục 1400×800 / 1067×480 / 400×860, tiếng Anh.
- Pan bè piano chính: đã mở (sampler piano có StereoPannerNode, chỉ Sáng tác đặt, rời Sáng tác trả về giữa; WAV có pan).
- **Dấu lặp (đang làm)**: `Composition.bars` (|: :| ×N, khung volta, segno / coda, D.C. / D.S., To Coda, Fine) — nốt lưu theo thứ tự viết, phát / xuất MIDI trải ra bằng `musicxml::repeats::expand` (cùng thuật toán với bản phát MusicXML); MusicXML ghi / đọc dấu lặp; sửa trên thước piano roll.
- Còn lại: chưa thử trên thiết bị thật / đàn thật, SMTP Gmail thật, Google thật.
- **E8 (2026-11-22)**: *Thu tự do* (menu ⋯ → Khi thu): không phát bài, không gõ nhịp, thời điểm theo đồng hồ máy; dừng thì
  `compose/tempoEstimate.ts` đoán nhịp độ (độ thẳng hàng theo lưới nửa phách × độ phủ phách, theo cửa sổ 8 giây, tiên
  nghiệm quanh 100 BPM) rồi dò phách (chịu nhanh / chậm dần) và đặt nốt theo phách vào ô bắt đầu thu; bài trống thì đặt
  nhịp độ bài = nhịp vừa chơi. Dải "nhịp độ đoán được" có ÷2 / ×2 / gõ BPM (đặt lại nốt, một bước hoàn tác). Giới hạn:
  nốt đen ở 160 BPM trùng hệt móc đơn ở 80 (thuật toán chọn 80); bài toàn nốt trắng / tròn quá thưa để đoán — dùng ô BPM.
  Thử tổng hợp: 12 kiểu nhịp (nốt đen 72 / 120 / 160, nhịp trộn móc đơn, chấm dôi, 3/4, trôi nhịp 12 %, lệch ±40 ms) —
  sai số vị trí ≤ 0,11 phách; E2E Twinkle 100 BPM: 14/14 nốt đúng phách. *Lượng tử hoá nối liền* khi thu (cả thu thường):
  cuối nốt gần đầu nốt kế (≤ một ô lưới hoặc 25 % quãng, tối đa một phách) kéo tới đúng nốt kế, còn lại làm tròn cuối nốt
  theo lưới — khuông không còn đầy dấu lặng ngắn. *Sửa thẳng trên khuông*: bấm giữ nốt trên bảng bản nhạc rồi kéo lên /
  xuống → dời theo bậc hoá biểu (nhãn "+n bậc", thả mới áp dụng; kéo < 6 px = bấm).

### Đã chốt (2026-11-21)

| Câu hỏi | Chốt |
|---|---|
| Phạm vi nhạc cụ | **Tất cả**: piano 2 khuông là trung tâm, thêm được bè giai điệu / giọng hát có **lời**, và các nhạc cụ khác (dây, kèn, bass, trống…) |
| Cách nhập làm trước | **Piano roll trước**; nhập từng bước và sửa trên khuông làm sau |
| Lưu / chia sẻ | **Tất cả**: xuất tệp + tài khoản, đồng bộ giữa các máy, chia sẻ bằng đường link |
| Đăng nhập | Mã 6 số / link qua email (SMTP cấu hình bằng biến môi trường) + Google (bản web); Apple khi lên iOS |
| Máy chủ | Máy chủ nhà (`apps/server` + SQLite trong Docker, sau Cloudflare Tunnel); chuyển VPS khi người dùng tăng |
| Khám phá | Không có trang công khai — chỉ ai có link mới xem được |

### Mục tiêu

Nhạc sĩ / người chơi đàn ghi lại ý tưởng và viết trọn một bản nhạc ngay trong app: chơi vào (đàn MIDI, micro, bàn phím
máy tính, chạm phím 3D) hoặc vẽ nốt, nghe lại (piano Salamander + nhạc cụ khác), thấy khuông nhạc cập nhật theo, rồi xuất
MIDI / MusicXML / WAV / PDF, gửi đường link cho người khác nghe / xem / luyện, hoặc mở bản vừa viết ở chế độ Luyện tập.
Piano vẫn là nhạc cụ chính (phím 3D, bàn tay ảo, chấm điểm chỉ áp cho bè piano); các bè khác là đệm do app phát.
Không cố thành DAW (không thu audio, không hiệu ứng / mix nhiều kênh) hay MuseScore đầy đủ: tập trung vào
**ghi ý tưởng nhanh → chỉnh → nghe / luyện → chia sẻ**.

Tiêu chí: từ lúc bấm **Sáng tác** đến lúc nghe lại 8 ô nhịp vừa chơi < 30 s; mọi thao tác hoàn tác được; không mất bài khi
tắt app đột ngột; bản xuất MusicXML (nhiều bè, có lời) mở đúng trong MuseScore; bài sửa trên máy tính hiện trên điện thoại
trong vài giây khi có mạng, sửa lúc mất mạng vẫn được.

### Mô hình dữ liệu: `Composition` (thời gian nhạc, không phải giây)

`Song` hiện tính bằng giây (đã áp tempo) — hợp để phát, không hợp để sửa (đổi tempo là phải tính lại mọi nốt, khuông nhạc
phải lượng tử hoá đoán lại). Bài sáng tác lưu theo **tick** (480 / phách đen) và chỉ đổi sang `Song` khi phát:

```ts
interface Composition {
  version: 1; id: string; title: string; composer?: string; created: number; modified: number;
  ppq: 480;
  meters: { tick: number; beats: number; beatType: number }[];   // tick luôn ở đầu ô nhịp
  tempos: { tick: number; bpm: number }[];                        // bpm theo phách đen
  keys:   { tick: number; fifths: number; mode: 'major' | 'minor' }[];
  parts:  Part[];                                                 // parts[0] mặc định là piano
  marks:  { tick: number; text: string; kind: 'section' | 'chord' | 'text' }[];  // chung cho cả bài
}
interface Part {
  id: string; name: string;
  instrument: string;            // khoá trong thư viện âm thanh: 'piano' | 'voice' | 'strings' | 'flute' | 'bass' | 'drums'…
  program?: number;              // General MIDI program khi xuất MIDI (trống: kênh 10)
  staves: 1 | 2;                 // piano 2 khuông (R = khuông 1, L = khuông 2); bè khác 1 khuông
  clef?: 'treble' | 'bass' | 'treble8vb' | 'percussion';
  transpose?: number;            // nhạc cụ dịch giọng (kèn Si giáng…): ghi khuông lệch so với tiếng thật
  volume: number; pan: number; muted: boolean; solo: boolean;
  notes: { id: string; tick: number; dur: number; midi: number; vel: number;   // vel 1..127
           staff: 1 | 2; voice?: 1|2|3|4; finger?: 1|2|3|4|5; spell?: -2|-1|0|1|2;
           lyric?: { text: string; syllabic: 'single' | 'begin' | 'middle' | 'end'; extend?: boolean }[]; // mỗi phần tử một lời (lời 1, lời 2…)
         }[];
  pedal?: { tick: number; down: boolean }[];                       // chỉ piano
  dynamics?: { tick: number; mark: 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff' | 'cresc' | 'dim'; staff: 1 | 2 }[];
}
```

- `compositionToSong()` (tempo map tick → giây, `measures` sinh từ `meters`) dựng **hai phần**: `Song` của bè piano (đúng
  hợp đồng hiện tại → Player, phím 3D, bàn tay, minimap, gõ nhịp, PracticeController không đổi) + danh sách bè đệm
  (`{ instrument, volume, pan, notes }`) mà Player phát qua sink riêng của từng nhạc cụ. Luyện tập: bè piano như bài thường,
  bè đệm luôn phát (như tay còn lại hiện nay). Bài không có bè piano → chỉ nghe, không luyện.
- Piano: `staff` 1 / 2 = tay phải / trái do người dùng quyết; nốt mới tự gán theo Đô giữa / tay đang chọn, đổi được.
- `spell` chỉ lưu khi người dùng ép cách viết (Fa♯ ↔ Sol♭); mặc định đánh vần theo hoá biểu (`notation::key::spell`).
- Trống: `midi` theo bảng trống General MIDI (36 = kick, 38 = snare, 42 = hi-hat…), khuông bộ gõ.
- Mọi phần tử có `id` ổn định → cần cho hoàn tác, chọn, và **gộp thay đổi khi đồng bộ**.

### Âm thanh nhiều nhạc cụ

- `Player` hiện đẩy mọi nốt vào một `VoiceSink`. Thêm `InstrumentRack`: mỗi nhạc cụ một sink (cùng AudioContext, cùng
  đồng hồ), qua `GainNode` + `StereoPannerNode` theo `volume` / `pan`, tắt / solo từng bè. Player lên lịch nốt của mọi bè
  trong cùng vòng lập lịch (như tíc gõ nhịp) → đúng tốc độ / lặp A–B / tua.
- Thư viện mẫu âm tải khi cần (như Salamander): mỗi nhạc cụ vài nốt mẫu, dịch cao độ giữa các mẫu. Ứng viên: **VSCO 2 CE**
  (CC0, dây / gỗ / đồng / bộ gõ), General MIDI soundfont dạng mẫu rời cho phần còn lại. **Kiểm lại giấy phép từng bộ trước
  khi dùng** (tránh CC-BY-SA / phi thương mại); ghi nguồn trong Cài đặt → Thông tin như Salamander.
- **Giọng hát**: không tổng hợp tiếng hát có lời (ngoài phạm vi, chất lượng kém); bè giọng phát bằng tiếng "aah" (hợp
  xướng) hoặc tiếng sáo, lời chỉ hiện trên khuông và trên thanh lời chạy theo khi phát (kiểu karaoke).
- Xuất MIDI ra đàn (`MidiOutSink`): mỗi bè một kênh MIDI + program change, để đàn / module ngoài tự phát.

### Ghi khuông nhạc: tách `notation` thành 2 tầng

`piano-core/src/notation` hiện làm cả lượng tử hoá (giây → tick) lẫn dựng MusicXML cho một part piano. Tách ra:

- `notation::engrave` — **tick → MusicXML, nhiều part**: chia bè, nối dấu qua vạch nhịp, chia hình nốt theo phách, liên ba,
  ngón, pedal; thêm hoá biểu / nhịp / tempo đổi giữa bài, khoá theo nhạc cụ, nhạc cụ dịch giọng, khuông bộ gõ (`<unpitched>`),
  **lời** (`<lyric>` + `<syllabic>` + `<extend>`, nhiều lời), ký hiệu hợp âm (`<harmony>`), chữ đoạn (`<rehearsal>`),
  cường độ (`<dynamics>`, `<wedge>`), `<score-instrument>` + `<midi-instrument>` theo `program`.
- `notation::quantize` — giây → tick như hiện nay, rồi gọi `engrave` (bài MIDI vẫn chạy y như cũ, test cũ phải qua).
- WASM mới: `composition_to_musicxml`, `composition_to_midi` (SMF type 1 bằng `midly`: track tempo + một track mỗi bè
  — piano có thể tách 2 track tay — program, kênh, nhịp, hoá biểu, pedal, lời dạng `Lyric` meta), `import_composition`
  (MIDI: mỗi track/kênh một bè, dùng `quantize`; MusicXML: đọc **mọi part** kèm lời — `parse_musicxml` hiện chỉ lấy part piano
  nên cần đường đọc riêng dùng lại `musicxml::dom`).

Phần sửa (lệnh, hoàn tác, chọn) viết bằng TS — cần nhanh từng thao tác và gắn chặt UI; phần dịch / xuất ở Rust để có test.

### Cách nhập nốt (theo thứ tự làm)

1. **Piano roll — làm đầu tiên**, dùng được cả chuột lẫn cảm ứng: Canvas 2D như Minimap, trục ngang = thời gian (lưới
   ô nhịp / phách), trục dọc = phím (cột phím đàn bên trái, bấm để nghe; bè trống thì là danh sách tên trống). Công cụ:
   Vẽ / Chọn / Xoá; kéo để dời, kéo mép để đổi độ dài, Alt-kéo để nhân bản; khung chọn nhiều nốt; bám lưới (1/4 … 1/32,
   liên ba, tắt); làn cường độ và làn pedal bên dưới. Danh sách bè bên trái: chọn bè đang sửa, các bè khác hiện mờ
   (bật / tắt), màu theo bè (bè piano: màu tay như trong app). Điện thoại: nhấn giữ để chọn, chụm 2 ngón để zoom.
2. **Thu trực tiếp**: đếm vào + gõ nhịp (đã có), chơi theo đàn MIDI / micro / bàn phím máy tính vào bè đang chọn; thời điểm
   lấy từ InputRouter (đã quy về đồng hồ chung, trừ độ trễ đầu vào). Thu đè (overdub), thu trong vòng lặp A–B (mỗi vòng một
   lớp, giữ lớp tốt nhất hoặc gộp), bè piano tự tách tay theo Đô giữa hoặc ép tay. Sau khi thu: **lượng tử hoá** tuỳ chọn
   (lưới, độ mạnh 0–100 %, chỉ đầu nốt / cả cuối nốt) — bản gốc giữ để hoàn tác. Thu tự do không gõ nhịp rồi đoán tempo /
   vạch nhịp: giai đoạn sau (khó).
3. **Lời**: chọn bè, bấm nốt đầu rồi gõ lời — dấu cách sang nốt kế, `-` tách âm tiết (vẽ gạch nối), `_` kéo dài; Tab sang
   lời 2. Tiếng Việt có dấu gõ bình thường (mỗi chữ một âm tiết nên hợp với dấu cách).
4. **Nhập từng bước** (kiểu MuseScore, làm sau piano roll): chọn trường độ (phím 1–7, `.` chấm dôi, `T` liên ba), bấm phím
   trên đàn MIDI / bàn phím máy tính / phím 3D → nốt đặt tại con trỏ, con trỏ tiến; giữ nhiều phím = hợp âm; `0` = dấu
   lặng; `Backspace` lùi.
5. **Khuông nhạc**: OSMD vẽ lại sau mỗi lần sửa (dừng tay 300 ms, vẽ ở khung ẩn rồi đổi để không nhấp nháy); bấm nốt trên
   khuông → chọn nốt tương ứng trong piano roll. Sửa thẳng trên khuông (kéo nốt lên xuống) để cuối — sửa nặng thì
   "Mở bằng MuseScore" (đã có) qua MusicXML xuất ra.

### Công cụ nhạc sĩ

- Chép / dán / nhân bản theo nốt hoặc theo ô nhịp (mọi bè hoặc bè đang chọn); chèn / xoá ô nhịp (dời phần sau của mọi bè);
  đảo, dịch giọng (nửa cung / quãng 8, theo hoá biểu hoặc tuyệt đối); đổi cường độ hàng loạt; kéo dài / thu ngắn (×2, ×½);
  chép giai điệu sang bè khác (vd. tay phải piano → bè sáo).
- **Hỗ trợ hoà âm**: chọn giọng → phím 3D / piano roll tô các nốt trong gam, tuỳ chọn "chỉ cho nốt trong gam"; bảng hợp
  âm theo bậc (I–vii°, dùng `learn/theory.ts`) — bấm là chèn hợp âm (khối / rải / Alberti / waltz) vào tay trái hoặc bè đệm;
  nhận ký hiệu hợp âm từ nốt đã chơi để ghi lên khuông; mẫu trống có sẵn (pop 4/4, ballad, waltz) cho bè trống.
- Đoạn (Intro / A / B / Điệp khúc) làm mốc: nhảy tới, lặp đoạn khi viết, kéo cả đoạn.
- Gán ngón tự động cho bè piano (Viterbi đã có); sửa ngón từng nốt.
- Hoàn tác / làm lại không giới hạn trong phiên (lệnh dạng diff, không chụp cả bài), phím tắt chuẩn
  (Ctrl+Z / Y / C / V / D / A, Delete, mũi tên = dời nửa cung / một ô lưới, Shift+mũi tên = quãng 8 / một ô nhịp).

### Lưu, xuất

- **Tệp `.piem`** (JSON có `version`, gzip) — định dạng gốc, giữ được mọi thứ (ID, bè, lời, đoạn, cài đặt lưới / zoom).
- Tự lưu mỗi lần sửa (gộp 2 s) **trên máy trước** (offline-first): web / Android dùng IndexedDB, desktop ghi vào thư mục
  dữ liệu app (lệnh Tauri) + giữ vài bản trước để khôi phục. Màn hình **Bài của tôi**: danh sách, tìm, đổi tên, nhân bản,
  xoá (thùng rác 30 ngày), trạng thái đồng bộ từng bài.
- Xuất: **MIDI**, **MusicXML / .mxl**, **WAV** (dựng offline bằng `OfflineAudioContext` + InstrumentRack, có pedal),
  **PDF / in** (SVG của OSMD ở chế độ trang, chọn in cả tổng phổ hoặc từng bè). Desktop: hộp lưu tệp; web / Android: tải
  về / chia sẻ hệ thống.
- **Luyện bài này**: mở bài đang viết ở chế độ Luyện tập / Chờ phím (bè piano + bè đệm), quay lại thì về đúng chỗ đang sửa.

### Tài khoản, đồng bộ, chia sẻ

**Máy chủ**: mở rộng `apps/server` (axum, đã có) thành API chung — OMR (đã có) + tài khoản + bài + chia sẻ; SQLite
(`sqlx`) cho dữ liệu, nội dung bài lưu dạng JSON nén trong DB (bài cỡ vài chục–vài trăm KB). Chạy trong Docker cạnh nginx
trên máy chủ nhà qua Cloudflare Tunnel như bản web (`deploy/pi/`) → `/api` hết trả 503. Sao lưu SQLite hằng ngày ra ngoài máy.

- **Đăng nhập**: đường link qua email (magic link, không mật khẩu) + Google; phiên bằng token lưu ở app (desktop:
  kho bí mật hệ điều hành qua Tauri; web: cookie HttpOnly). Cùng tài khoản này dùng luôn cho **đồng bộ tiến độ học**
  (việc đang để ngỏ ở phần Bài học).
- **Đồng bộ** (offline-first): mỗi bài có `rev` trên máy chủ. App đẩy bài đã đổi khi có mạng (gộp 5 s), kéo bài mới khi mở
  app / quay lại app / mỗi 60 s. Hai máy cùng sửa một bài khi mất mạng → **gộp 3 chiều theo `id`** (bản chung gần nhất ↔
  bản máy ↔ bản máy chủ: thêm / xoá / sửa nốt khác nhau thì gộp được; cùng sửa một nốt thì lấy bản mới hơn và giữ bản kia
  thành "Bản xung đột" để người dùng chọn). Lịch sử phiên bản trên máy chủ (giữ 30 ngày), khôi phục được.
- **Chia sẻ bằng link**: `https://piano.dainn.online/s/<mã>` (mã ngẫu nhiên ≥ 128 bit) mở bản web ở chế độ **chỉ xem**:
  nghe, xem tổng phổ, phím 3D + bàn tay, Luyện tập bè piano, tải MIDI / PDF; nút "Lưu bản sao để sửa" (cần đăng nhập).
  Quyền: tắt link bất cứ lúc nào, tuỳ chọn cho tải tệp hay không; link trỏ tới bản chụp lúc chia sẻ hoặc luôn bản mới nhất.
  Mở link trong app desktop / Android (deep link) nếu đã cài.
- **Mời sửa chung** (không đồng thời): chia sẻ với email cụ thể quyền sửa, dùng cùng cơ chế đồng bộ / gộp ở trên.
  Sửa đồng thời thời gian thực (CRDT, thấy con trỏ người khác) **không làm** trong kế hoạch này.
- An toàn: giới hạn cỡ bài (vd. 5 MB) và số bài, giới hạn tần suất API, kiểm tra JSON theo schema phía server, không lưu
  gì ngoài email + bài; xoá tài khoản xoá hết dữ liệu.

### Giao diện

- Nút **Sáng tác** cạnh Mở bài / Học. Chế độ sáng tác thay dock dưới bằng: thanh công cụ (công cụ, trường độ, lưới,
  Thu ●, giọng / nhịp / tempo, hoàn tác, Chia sẻ) + danh sách bè (thêm bè, nhạc cụ, âm lượng, tắt / solo) + piano roll;
  panel bản nhạc (phím `N`) hiện tổng phổ hoặc chỉ bè đang chọn.
- Đàn 3D thu nhỏ lại nhưng vẫn hiện (phím đang kêu của bè piano — hoặc bè đang chọn nếu là nhạc cụ có phím, bàn tay, chạm để
  nhập nốt); nút ẩn đàn để piano roll chiếm chỗ. Camera Theo nhạc dùng nguyên CameraRig.
- Điện thoại ngang: piano roll + thanh công cụ thu gọn (một hàng biểu tượng), danh sách bè thành menu; điện thoại dọc: xem,
  nghe, thu và nhập từng bước — sửa piano roll khuyến khích xoay ngang.
- Ra khỏi chế độ sáng tác không cần hỏi lưu (đã tự lưu); mở bài khác từ Mở bài → bài sáng tác vẫn nằm trong Bài của tôi.

### Kiến trúc

```
web/src/compose/
  model.ts            Composition / Part, ID, tra ô nhịp / phách ↔ tick, tick ↔ giây theo tempo map
  commands.ts         lệnh sửa (thêm / xoá / dời / đổi độ dài / dịch giọng / lượng tử hoá / lời…) trả về diff đảo ngược được
  history.ts          ngăn xếp hoàn tác, gộp thao tác kéo liên tục thành một bước
  ComposeController   trạng thái chế độ (bè, công cụ, chọn, con trỏ, lưới), nối Player / InputRouter / camera / OSMD
  recorder.ts         thu trực tiếp, overdub, vòng lặp, lượng tử hoá
  stepInput.ts        nhập từng bước
  lyrics.ts           gõ lời, tách âm tiết
  harmony.ts          gam, hợp âm theo bậc, mẫu đệm, mẫu trống, đoán hợp âm
  storage.ts          IndexedDB / Tauri fs, tự lưu, bản khôi phục, `.piem`
  sync.ts             hàng đợi đẩy / kéo, gộp 3 chiều, bản xung đột
  export.ts           MIDI / MusicXML / WAV / PDF
web/src/audio/InstrumentRack.ts, instruments/   sink theo nhạc cụ, nạp mẫu âm khi cần
web/src/account/      đăng nhập, phiên, API client (dùng chung cho đồng bộ tiến độ học)
ui/compose/           ComposeToolbar, PartList, PianoRoll (canvas), VelocityLane, PedalLane, LyricEditor, ChordPalette,
                      MyPieces, ShareDialog, SharedView
crates/piano-core/src/notation/{engrave,quantize}.rs, compose.rs (Composition ↔ Song, SMF writer, import nhiều part, merge 3 chiều)
apps/server/src/      auth.rs, pieces.rs (CRUD + rev + lịch sử), share.rs, db.rs (SQLite, migration)
```

Gộp 3 chiều viết bằng Rust trong `piano-core` → cùng một mã chạy ở app (WASM) và máy chủ, test một lần.
Không đổi PracticeController; Player chỉ thêm đường phát bè đệm.

### Lộ trình

| Giai đoạn | Nội dung | Kiểm chứng |
|---|---|---|
| **E0. Mô hình + dịch** | `Composition` / `Part` (nhiều bè ngay từ đầu để khỏi đổi định dạng sau), `compositionToSong`; tách `notation` thành `engrave` / `quantize`; `composition_to_musicxml`, `composition_to_midi`, `import_composition` | Test cũ của `notation` vẫn qua; vòng tròn Composition → MusicXML → `parse_musicxml` → Song khớp `compositionToSong` cho bè piano (cao độ, thời điểm ±1 ms, tay); MIDI → Composition → MIDI giữ nguyên nốt |
| **E1. Piano roll (bè piano)** | Vẽ / chọn / dời / đổi độ dài / xoá, lưới, làn cường độ / pedal, hoàn tác, phát + phím 3D, tự lưu, Bài của tôi | Viết 8 ô nhịp bằng chuột trên máy tính và bằng chạm trên điện thoại; tắt app giữa chừng → mở lại còn nguyên; 5.000 nốt vẫn cuộn / kéo 60 fps |
| **E2. Thu** | Đếm vào, thu MIDI / micro / bàn phím máy tính, overdub, vòng lặp, lượng tử hoá | `midiInject` chơi demo theo gõ nhịp → sau lượng tử hoá trùng bài gốc; overdub tay trái lên tay phải đã thu |
| **E3. Khuông nhạc + nhạc lý** | OSMD vẽ trực tiếp, chọn đồng bộ khuông ↔ piano roll, giọng / nhịp / tempo đổi giữa bài, gam, bảng hợp âm, mẫu đệm, đoạn, chép / dán ô nhịp, dịch giọng | Bài đổi 4/4 → 3/4 và đổi giọng giữa bài hiện đúng trên khuông và trong MuseScore; vẽ lại ≤ 300 ms với 100 ô nhịp |
| **E4. Nhiều bè + lời** | InstrumentRack, thư viện mẫu âm (đã kiểm giấy phép), danh sách bè, bè giọng + gõ lời, khoá / nhạc cụ dịch giọng, bè trống + mẫu trống, MIDI out nhiều kênh | Bài giọng hát (lời tiếng Việt) + piano + bass + trống: phát đúng nhịp, tổng phổ có lời đúng âm tiết, mở đúng trong MuseScore; luyện bè piano trong khi app phát 3 bè còn lại |
| **E5. Xuất + mở bài có sẵn** | MIDI, MusicXML, WAV, PDF (tổng phổ / từng bè); mở MIDI / MusicXML (mọi part) / bài OMR ra sửa; Luyện bài này; nhập từng bước | File xuất mở đúng trong MuseScore và một DAW; WAV khớp tiếng phát trong app; bài OMR sửa nốt sai rồi luyện được; gõ lại Ode to Joy bằng nhập từng bước |
| **E6. Tài khoản + đồng bộ** | `apps/server`: SQLite, đăng nhập email / Google, API bài + `rev` + lịch sử; `sync.ts` + gộp 3 chiều; đồng bộ tiến độ học; triển khai lên máy chủ nhà | Sửa trên desktop → điện thoại thấy trong ≤ 60 s; hai máy sửa khác chỗ lúc mất mạng → gộp đủ; sửa cùng nốt → có Bản xung đột; fuzz gộp 3 chiều không mất nốt |
| **E7. Chia sẻ** | Link chỉ xem, chế độ SharedView trên web, lưu bản sao, mời sửa theo email, tắt link, deep link vào app | Mở link ở trình duyệt chưa đăng nhập: nghe / xem / luyện được; tắt link → 404; người được mời sửa → chủ bài thấy thay đổi |
| E8. Hoàn thiện | Bố cục điện thoại, phím tắt trong Cài đặt, đa ngôn ngữ (`en.ts`), thu tự do đoán tempo, sửa thẳng trên khuông | Quét chữ tiếng Anh; dùng thử với 2–3 người viết nhạc thật, ghi chỗ vướng |

E0–E3 dùng được ngay cho người viết piano; E4 mở rộng nhạc cụ; E6–E7 cần máy chủ chạy ổn định nên làm sau cùng.

### Rủi ro

- **Ghi khuông đúng như người viết muốn** (bè, nối dấu, dấu hoá, lời) khó hơn phát; tick chính xác nên không phải đoán như
  MIDI, nhưng vẫn cần cho ép bè / cách viết khi tự động sai. Sửa phức tạp → MuseScore.
- **OSMD vẽ lại chậm** với tổng phổ nhiều bè, bài dài → chỉ vẽ lại khi dừng tay, đo ở E3 / E4; nếu chậm thì vẽ riêng vùng
  ô nhịp quanh chỗ sửa hoặc chỉ vẽ bè đang chọn.
- **Mẫu âm nhạc cụ**: giấy phép (cần CC0 / tương thích), dung lượng tải (mỗi nhạc cụ vài MB → chỉ tải khi bài dùng),
  bộ nhớ trên điện thoại khi nhiều bè.
- **Lượng tử hoá bản thu tự do** dễ sai nhịp (đã thấy ở MIDI → bản nhạc) → mặc định thu theo gõ nhịp.
- **Micro chơi tự do** (không có gợi ý bản nhạc) độ bắt thấp hơn (hợp âm ~0,67) → ghi rõ: thu bằng micro hợp giai điệu đơn.
- **Máy chủ nhà** cho tài khoản / bài của người khác: mất điện / mạng là không đồng bộ được (app vẫn chạy offline), cần sao lưu
  và giám sát; dữ liệu cá nhân (email) → chính sách riêng tư, xoá tài khoản. Nếu người dùng tăng thì chuyển lên VPS.
- **Gộp 3 chiều** sai là mất bài của người dùng → luôn giữ lịch sử phiên bản trên máy chủ và bản xung đột, test fuzz.
- Phạm vi rất rộng (8 giai đoạn) → mỗi giai đoạn phát hành được riêng, không chờ xong hết.

### Câu hỏi mở

- Dịch vụ gửi email (SMTP) cho mã đăng nhập: chưa chọn — chạy được ở chế độ dev (in mã ra log) trong lúc chờ.
- Google Client ID cho đăng nhập Google trên web: cần tạo trong Google Cloud Console.

## Kế hoạch: người dùng và giấy phép (chưa làm)

### Đã chốt (2026-11-22)

| Câu hỏi | Chốt |
|---|---|
| Mô hình giá | Freemium + Pro theo tháng / năm + mua đứt; bảng Free / Pro như dưới; dùng thử 14 ngày |
| Thanh toán Việt Nam | PayOS (VietQR) — **chờ đăng ký kinh doanh** trước khi làm L3 |
| Thanh toán quốc tế | Paddle hoặc Lemon Squeezy — chọn sau khi xác nhận nhận tiền về Việt Nam được |
| Cửa hàng | Chưa lên Google Play / App Store; tiếp tục phát hành qua GitHub (L6 để sau) |
| Mã nguồn PiEm | Độc quyền, phát hành kèm EULA |

Gồm 3 phần: **người dùng** (tài khoản, hồ sơ, quyền riêng tư, quản trị), **giấy phép bán app** (gói miễn phí / Pro, thanh
toán, kích hoạt), và **giấy phép mã nguồn / tài nguyên bên thứ ba** (tuân thủ khi phát hành và khi bán).
Nền đã có (đang làm trong chế độ Sáng tác): `apps/server` có bảng `users`, `sessions`, đăng nhập mã email + Google,
bài / chia sẻ / tiến độ học. Phần này mở rộng lên trên, migration mới, không làm lại.

### Nguyên tắc

- **App chạy được không cần tài khoản**: phát bài, luyện tập với đàn MIDI / micro, bài học cơ bản, sáng tác lưu trên máy.
  Tài khoản chỉ cần cho thứ phải có máy chủ (đồng bộ, chia sẻ, OMR trên web) và để mua Pro.
- **Máy chủ là nguồn sự thật về quyền** (entitlement); app giữ bản ký số để dùng offline.
- Tính năng chạy trên máy chủ (OMR, đồng bộ, chia sẻ) kiểm quyền **ở máy chủ**; tính năng chạy trên máy chỉ kiểm ở app —
  chấp nhận có thể bị bẻ (mã JS / WASM nằm trên máy người dùng), không đầu tư DRM nặng.
- Mua một lần dùng mọi nền tảng (Windows, macOS, Android, web) bằng cùng tài khoản.

### Phần 1 — Người dùng

| Hạng mục | Nội dung |
|---|---|
| Hồ sơ | Tên hiển thị, ảnh đại diện (chữ cái đầu mặc định; tải ảnh ≤ 1 MB, cắt vuông, lưu trên máy chủ), ngôn ngữ, kiểu gọi tên nốt — đồng bộ cùng cài đặt |
| Đăng nhập | Mã email + Google (đã có); **Apple** khi lên iOS (bắt buộc nếu có đăng nhập bên thứ ba); liên kết / gỡ liên kết phương thức; đổi email (xác nhận cả email cũ và mới) |
| Phiên & thiết bị | Danh sách thiết bị đang đăng nhập (tên máy, nền tảng, lần cuối dùng), đăng xuất từ xa, đăng xuất mọi nơi; giới hạn số thiết bị **kích hoạt Pro** (đề xuất 5), không giới hạn số thiết bị chỉ đăng nhập |
| Quyền riêng tư | Tải về toàn bộ dữ liệu (JSON + bài `.piem`), xoá tài khoản (đã có — thêm 7 ngày chờ có thể huỷ, huỷ gói trả phí trước), không thu thập phân tích mặc định; nếu thêm đo lường thì tự host, ẩn danh, có nút tắt |
| Pháp lý | Điều khoản sử dụng, Chính sách quyền riêng tư (theo Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân; GDPR nếu bán quốc tế), đồng ý khi tạo tài khoản; trang tĩnh trên web + link trong app |
| Trẻ em | Bài học hướng tới cả trẻ em → tài khoản cho người dưới 16 tuổi cần phụ huynh đồng ý, hoặc chỉ cho dùng không tài khoản (đơn giản hơn — đề xuất) |
| Quản trị | Trang admin (web, chỉ tài khoản có vai trò `admin`): tìm người dùng, xem gói / lịch sử thanh toán, cấp / thu hồi gói thủ công, mã khuyến mãi, gỡ link chia sẻ bị báo cáo, khoá tài khoản lạm dụng; mọi thao tác admin ghi nhật ký |
| Báo cáo nội dung | Trang chia sẻ có nút "Báo cáo" (vi phạm bản quyền / nội dung xấu) → hàng đợi admin; quy trình gỡ theo yêu cầu bản quyền |

### Phần 2 — Giấy phép bán app (Free / Pro)

**Mô hình đề xuất: freemium + Pro theo tháng / năm + mua đứt (lifetime).**

| Tính năng | Miễn phí | Pro |
|---|---|---|
| Phát MIDI / MusicXML, phím 3D, bàn tay, camera | ✓ | ✓ |
| Luyện tập, Chờ phím, chấm điểm, đàn MIDI, micro | ✓ | ✓ |
| Bài học | Chương 0–2 + Tìm phím | Toàn bộ lộ trình, buổi tập hằng ngày, thư viện bài hát |
| Sáng tác | — (chốt 2026-11-22: Free không dùng Sáng tác; xem link chia sẻ chỉ-xem vẫn được) | Nhiều bè + lời, xuất WAV / PDF |
| PDF → bản nhạc (OMR) | — (chốt 2026-11-23: chỉ Pro mở PDF / ảnh, kể cả bản desktop chạy Audiveris trên máy; MIDI / MusicXML vẫn mở tự do) | 200 trang / tháng (OMR tốn CPU máy chủ) |
| Đồng bộ đám mây | Tiến độ học | Tiến độ học + bài sáng tác |
| Chia sẻ link | — | Không giới hạn, mời sửa chung |
| Lớp học | Vào lớp bằng mã, học bài được giao | Mở lớp, giao bài, xem tiến độ học sinh |

- Dùng thử Pro 14 ngày (một lần mỗi tài khoản, không cần thẻ).
- Giá: theo VND cho Việt Nam, USD cho nơi khác; năm ≈ 8 tháng; mua đứt ≈ 2,5 năm. Con số cụ thể chốt sau khảo sát.
- Lớp học bản tối thiểu đã làm (2026-11-22, mục *Lớp học* bên dưới); gói giáo dục (giáo viên mua nhiều suất Pro cho học
  sinh): để sau.

**Thanh toán** (người bán ở Việt Nam — **Stripe không mở tài khoản người bán Việt Nam**):

| Kênh | Dùng cho | Ghi chú |
|---|---|---|
| **PayOS / VietQR** (hoặc VNPay, MoMo) | Người dùng Việt Nam: chuyển khoản QR, ví | Phí thấp; webhook xác nhận; cần đăng ký kinh doanh và xuất hoá đơn điện tử — **cần kiểm tra yêu cầu pháp lý** |
| **Paddle** hoặc **Lemon Squeezy** (Merchant of Record) | Quốc tế: thẻ, PayPal, thuế VAT / sales tax do họ lo | Hỗ trợ subscription, license key, hoàn tiền; **cần xác nhận nhận được tiền về Việt Nam** trước khi chọn |
| Google Play Billing | Chỉ khi phát hành trên Google Play | Chính sách Play bắt buộc dùng Play Billing cho hàng số (APK tự phân phối qua GitHub như hiện nay thì không) |
| Apple In-App Purchase | Khi lên iOS / Mac App Store | Bắt buộc với hàng số trên App Store |
| Thủ công / mã | Tặng, khuyến mãi, hoàn tiền, chuyển khoản tay | Admin cấp |

**Kiến trúc quyền (entitlement):**

```
Nhà thanh toán ──webhook (kiểm chữ ký)──► apps/server: billing/
                                            ├─ orders        (mọi giao dịch, idempotent theo id nhà cung cấp)
                                            ├─ entitlements  (user_id, plan, source, starts, expires, status)
                                            └─ license token (Ed25519, ký trên máy chủ)
App ── GET /api/license ──► { plan, features, expires, deviceId, iat, exp } đã ký
App kiểm chữ ký bằng khoá công khai nhúng sẵn (khoá RIÊNG, không dùng chung khoá minisign của updater)
```

- Token sống 7 ngày, làm mới khi có mạng; **hết mạng vẫn dùng Pro tới 30 ngày** sau lần làm mới cuối.
  Đồng hồ máy bị chỉnh lùi → dựa thêm vào `iat` lớn nhất đã thấy.
- `deviceId`: ngẫu nhiên tạo lần đầu, lưu trong app (desktop: kho bí mật hệ điều hành; web: IndexedDB); kích hoạt = gắn
  deviceId vào tài khoản, vượt giới hạn → chọn thiết bị cần gỡ.
- Frontend: `web/src/license/` — `entitlements.ts` (`has('compose.multiPart')`, `quota('omr.pages')`), trạng thái có onChange;
  một chỗ duy nhất quyết định khoá / mở; UI khoá hiện bảng **Nâng cấp** (lợi ích, giá theo vùng, nút mua → trang thanh toán
  của nhà cung cấp, quay lại app tự làm mới token).
- Máy chủ: middleware `require_feature("sync")` trên các endpoint; hạn mức OMR đếm theo tháng.
- Hết hạn / huỷ: dữ liệu không bị xoá — bài nhiều bè vẫn mở và phát được, chỉ khoá sửa phần Pro; đồng bộ dừng, bài trên
  máy chủ giữ 12 tháng.
- Hoàn tiền / chargeback từ webhook → thu hồi quyền ngay.

### Phần 3 — Giấy phép mã nguồn và tài nguyên

| Thành phần | Giấy phép | Việc phải làm |
|---|---|---|
| Audiveris (OMR) | **AGPL-3.0** | Gọi như chương trình riêng, không sửa, không link — giữ như hiện tại. Ghi rõ trong app + trang web, link mã nguồn Audiveris; nếu sửa Audiveris trên máy chủ → phải công bố bản sửa. Desktop tải module OMR khi cần: kèm bản AGPL + nguồn |
| Salamander Grand Piano | CC-BY 3.0 | Ghi nguồn (đã có trong Cài đặt → Thông tin) |
| FluidR3_GM (mẫu nhạc cụ, bản MIDI.js) | CC-BY 3.0 / MIT | Ghi nguồn (đã thêm) |
| WebXR generic hand | MIT | Kèm thông báo |
| OSMD | BSD-3-Clause | Kèm thông báo |
| pdf.js | Apache-2.0 | Kèm thông báo + NOTICE |
| Three.js, Tone.js, React, Tauri | MIT / MIT / MIT / MIT-Apache | Kèm thông báo |
| Crate Rust, gói npm | nhiều loại | Sinh tự động (dưới) |
| Bài hát trong thư viện | Phạm vi công cộng (giai điệu) | Chỉ dùng bản phổ tự dựng, không chép bản phổ có bản quyền; ghi năm / tác giả |

- **Sinh `THIRD_PARTY_NOTICES` tự động khi build**: `cargo about` (Rust) + `license-checker` / rollup-plugin-license (npm),
  gộp với danh sách tài nguyên ở trên → một trang trong Cài đặt → Thông tin → *Giấy phép bên thứ ba*, kèm theo bộ cài / APK.
- **Chặn giấy phép không hợp** trong CI / `scripts/release.mjs`: `cargo deny check licenses` + kiểm npm — từ chối
  GPL / AGPL / CC-BY-SA / NC trong mã được đóng gói vào app (Audiveris chạy riêng nên được miễn).
- **Giấy phép của chính PiEm**: hiện chưa có tệp LICENSE và trường `license` trong `Cargo.toml` / `package.json`.
  Đề xuất: mã nguồn **độc quyền** (proprietary, repo riêng tư), app phát hành kèm **EULA** (hiện khi cài NSIS / lần đầu mở);
  ghi `license = "LicenseRef-PiEm-Proprietary"` / `"UNLICENSED"`. Repo `piem-releases` công khai chỉ chứa bản build + EULA.
- Nội dung người dùng: bài sáng tác / PDF tải lên thuộc về người dùng; Điều khoản cho phép PiEm lưu / xử lý chỉ để phục vụ
  chính họ; người chia sẻ link tự chịu trách nhiệm bản quyền bài chia sẻ.

### Kiến trúc

```
apps/server/src/
  account/            (đã có) + profile.rs, devices.rs, export.rs, admin.rs, reports.rs
  billing/            mod.rs, payos.rs, paddle.rs (hoặc lemonsqueezy.rs), webhook.rs, entitlements.rs, token.rs (Ed25519), quota.rs
web/src/
  account/            (đã có) + profile, thiết bị
  license/            entitlements.ts, token.ts (kiểm chữ ký bằng WebCrypto Ed25519 hoặc WASM), UpgradeSheet.tsx, PlanSettings.tsx
  (trang quản trị trong app đã gỡ 2026-11-22 — nội dung, chiến dịch, mã khuyến mãi quản lý trong Strapi)
scripts/licenses.mjs  sinh THIRD_PARTY_NOTICES + kiểm giấy phép, gọi từ release.mjs
legal/                EULA, terms, privacy (vi + en) — build thành trang tĩnh
```

### Lộ trình

| Giai đoạn | Nội dung | Kiểm chứng |
|---|---|---|
| **L0. Tuân thủ giấy phép** | `scripts/licenses.mjs`, `cargo deny`, trang Giấy phép bên thứ ba, LICENSE / EULA của PiEm, trường `license` | Release thử: bộ cài + APK có NOTICES; thêm cố ý một crate GPL → release bị chặn |
| **L1. Người dùng** | Hồ sơ, ảnh, thiết bị / đăng xuất từ xa, đổi email, liên kết phương thức, tải dữ liệu, xoá có thời gian chờ, Điều khoản + Chính sách | Test tích hợp server; xoá tài khoản xoá hết dữ liệu + ảnh; tải dữ liệu mở lại được trong app |
| **L2. Quyền + token** | Bảng entitlements / orders, token Ed25519, `license/entitlements.ts`, khoá tính năng theo bảng Free / Pro, dùng thử 14 ngày, cấp tay qua admin CLI | Offline 29 ngày vẫn Pro, ngày 31 về Free; sửa token 1 byte → từ chối; đếm hạn mức OMR đúng |
| **L3. Thanh toán Việt Nam** | PayOS (QR) — đơn hàng, webhook, idempotent, gia hạn thủ công (QR không tự trừ tiền định kỳ → nhắc gia hạn qua email) | Môi trường sandbox: mua → Pro trong ≤ 10 s; webhook gửi lặp không cấp 2 lần; chữ ký sai bị từ chối |
| **L4. Thanh toán quốc tế** | Paddle / Lemon Squeezy: subscription, mua đứt, hoàn tiền, đổi gói, cổng tự quản lý gói | Sandbox: mua, gia hạn, huỷ, hoàn tiền → quyền đổi đúng |
| **L5. Quản trị** | Trang admin, mã khuyến mãi, báo cáo nội dung, nhật ký admin | Admin cấp / thu hồi; người không phải admin gọi API admin → 403 |
| L6. Cửa hàng | Google Play Billing, Apple IAP (khi lên store) — xác minh biên lai phía server, chung bảng entitlements | Làm khi quyết định lên store |

**L0 — xong (2026-11-22)**: `scripts/licenses.mjs` (sinh `THIRD_PARTY_NOTICES.txt` + `third-party-licenses.json`, `--check` chặn GPL / AGPL / CC-BY-SA / NC / không rõ, gọi `cargo deny`), `deny.toml`, `LICENSE`, `legal/` (EULA, điều khoản, quyền riêng tư — bản nháp chờ luật sư), EULA trong bộ cài NSIS, trang Giấy phép bên thứ ba trong Cài đặt → Thông tin, release / android-release kiểm trước khi build. 385 crate + 29 gói npm, không có copyleft mạnh; Audiveris không nằm trong gói nào. Build thử bộ cài NSIS (2026-11-22): trang EULA có trong script; Tauri tự thêm BOM nên `legal/EULA.txt` không được có
BOM (bản cũ có → bộ cài nhận hai BOM, đã bỏ).

**L1 & L2 — xong (2026-11-22)**:
- **L1 (Người dùng & Thiết bị)**: `PATCH /api/me` (đổi tên hiển thị), migration DB 3 (`user_agent`, `ip`, `device_id`), `GET /api/me/sessions` (xem danh sách thiết bị/phiên, đánh dấu phiên hiện tại), `DELETE /api/me/sessions/{id}` & `DELETE /api/me/sessions` (đăng xuất thiết bị khác từ xa), `GET /api/me/export` (xuất file JSON bản sao lưu toàn bộ bài sáng tác, lịch sử, tiến độ học, quyền sở hữu). **Giới hạn phiên đăng nhập tối đa 3 thiết bị**: chặn đăng nhập thiết bị thứ 4 (trừ khi xác nhận đá phiên cũ nhất `force: true`), tự động tái sử dụng phiên trên cùng `device_id`. Tích hợp toàn diện vào `AccountModal.tsx`, `AccountPanel.tsx` và `api.ts`.
- **L2 (Quyền & Token Ed25519)**: Module `account::token` ký token Ed25519 (compact `payload.sig`), trả kèm trong `GET /api/license` và `POST /api/license/trial`. Client `license/token.ts` xác thực chữ ký bằng WebCrypto API Ed25519, bảo vệ chống lùi đồng hồ hệ thống (`iat` checking) và ân hạn 30 ngày offline grace period. 27/27 test tích hợp server và typecheck client đều đạt 100%.

**L3 — xong (2026-11-22)**:
- **L3 (Thanh toán Việt Nam — PayOS / VietQR)**:
  - Backend: Bảng `orders` (migration 4), module `account::billing` xử lý tạo đơn hàng `POST /api/billing/checkout`, API tra cứu đơn `GET /api/billing/orders/{orderCode}`, webhook `POST /api/billing/webhook/payos` với kiểm tra chữ ký HMAC-SHA256 chuẩn PayOS, xử lý idempotent (không cấp lặp khi webhook gửi lại), cấp quyền Pro (1 tháng 99k, 1 năm 699k, trọn đời 1.490k). Hỗ trợ mock payment trong môi trường dev. 28/28 test tích hợp pass 100%.
  - Frontend: `web/src/license/UpgradeSheet.tsx` hiển thị chọn 3 gói (1 tháng, 1 năm - tiết kiệm 41%, trọn đời), nút tạo đơn hàng và thanh toán VietQR / PayOS, tự động polling trạng thái đơn hàng và kích hoạt quyền Pro ngay khi thanh toán thành công. Đa ngôn ngữ đầy đủ.

**L5 — xong (2026-11-22)**:
- **L5 (Quản trị, Mã khuyến mãi, Kiểm duyệt & Nhật ký Admin)**:
  - Backend (`apps/server/src/account/admin.rs`, `db.rs` migration 5):
    - Khởi tạo 4 bảng mới: `promo_codes`, `promo_redemptions`, `reports`, `admin_logs`.
    - Bảo vệ nghiêm ngặt: extractor `AdminUser` xác thực email người dùng với `admin_emails` (từ cấu hình / env `PIEM_ADMIN_EMAILS`), trả `403 Forbidden` đối với người dùng thông thường.
    - API thống kê & quản trị: `GET /api/admin/stats` (tổng user, bài nhạc, đơn hàng, tổng doanh thu, user Pro active), `GET /api/admin/users` (tìm kiếm người dùng), `POST /api/admin/grant` (cấp trực tiếp Pro).
    - ~~Mã khuyến mãi & Quà tặng: `GET/POST /api/admin/promos`, `DELETE /api/admin/promos/{code}`~~ — đã gỡ (2026-11-22), mã soạn trong Strapi (xem dưới).
    - Đổi mã người dùng: `POST /api/license/redeem` (kiểm tra hạn dùng, lượt dùng tối đa, chống dùng lặp mỗi tài khoản).
    - Báo cáo & Kiểm duyệt nội dung: `POST /api/s/{code}/report`, `GET /api/admin/reports`, `DELETE /api/admin/shares/{code}` (gỡ nội dung và đánh dấu đã xử lý).
    - Nhật ký kiểm toán: `GET /api/admin/logs`, tự động ghi lại mọi thao tác của admin (cấp quyền, tạo/xoá mã, gỡ nội dung).
    - 29/29 integration tests pass 100% (`tests/api.rs`).
  - Frontend (`AccountModal.tsx`, `SharedView.tsx`; `AdminDashboard.tsx` đã gỡ 2026-11-22):
    - `AccountModal.tsx`: ô đổi mã quà tặng / ưu đãi kích hoạt tức thì.
    - `SharedView.tsx`: Hỗ trợ người dùng gửi báo cáo vi phạm nội dung chia sẻ.
    - Bản dịch song ngữ Anh - Việt đầy đủ trong `en.ts`, typecheck `tsc --noEmit` và `npm run build` vượt qua 100%.

**Chuyển quản trị sang Strapi (2026-11-22)**: bảng quản trị trong app đã gỡ (`web/src/ui/admin/`, các hàm `/api/admin/*`
trong `account/api.ts`). **Chiến dịch** (loại `campaign`) và **mã khuyến mãi** (loại `promo-code`) soạn / xuất bản trong
Strapi, tới máy chủ qua bản phát hành (`campaigns`, `promoCodes` trong `PUT /api/content/publish`); máy chủ không còn API
sửa hai thứ này (`/api/admin/campaigns*`, `/api/admin/promos*` đã gỡ). Danh sách gửi lên là đầy đủ: gỡ xuất bản → chiến
dịch tắt, mã hết hạn ngay (lịch sử đổi mã giữ lại để không đổi lại được); bản phát hành không kèm khoá → giữ nguyên. Mã
khuyến mãi không ghi vào `content/` của repo (bí mật) — chỉ `cms.mjs release` (kéo thẳng từ Strapi) gửi lên. Webhook
Phát hành bắt cả `campaign`, `promo-code`; vai trò Biên tập được xuất bản chiến dịch / mã, Giáo viên không thấy hai loại
này. Sửa kèm: popup chiến dịch đọc `bannerUrl` trong khi máy chủ trả `imageUrl` → ảnh banner chưa từng hiện.

**Trang "PiEm · Quản trị" trong Strapi (2026-11-22)** — phần quản trị còn lại cũng chuyển vào Strapi: plugin cục bộ
`cms/strapi/src/plugins/piem-admin` (mục menu trái, 4 tab: Tổng quan · Người dùng + cấp / thu Pro · Báo cáo vi phạm
(Không vi phạm / Gỡ link) · Nhật ký). Route admin của plugin (Strapi kiểm phiên quản trị + quyền) chuyển tiếp tới
`/api/admin/*` của piem-server bằng token dịch vụ `PIEM_ADMIN_TOKEN` kèm `X-PiEm-Actor` (nhật ký ghi `cms:<email>`); lỗi
xác thực phía PiEm trả 502 để trang Strapi không tự đăng xuất. Quyền theo vai trò Strapi: `read`, `moderate` (Biên tập có
qua `cms:setup`), `grant` (mặc định chỉ Super Admin). Máy chủ thêm `POST /api/admin/reports/{id}/dismiss`; danh sách báo
cáo lấy tên bài từ chính bài khi link không lưu tên (link "live"). Kiểm chứng: test tích hợp token dịch vụ; image
Strapi build kèm plugin + PostgreSQL riêng + piem-server thật: `cms:setup` (vai trò, quyền plugin, loại `promo-code`),
gọi route plugin (thống kê, tìm, cấp 90 ngày, chặn gói sai 400, bỏ qua báo cáo, 401 khi chưa đăng nhập), Edge headless:
Super Admin thấy form cấp Pro và thu hồi được, Biên tập không thấy form cấp Pro nhưng có nút kiểm duyệt.

### Rủi ro

- **Pháp lý khi thu tiền ở Việt Nam**: cần đăng ký kinh doanh, kê khai thuế, hoá đơn điện tử; bán quốc tế qua Merchant of
  Record giảm gánh thuế nước ngoài. Cần hỏi kế toán / luật sư trước L3.
- **AGPL của Audiveris** khi bán OMR như dịch vụ: an toàn chừng nào chỉ gọi chương trình không sửa; mọi bản vá Audiveris
  phải công bố. Có thể cân nhắc liên hệ tác giả Audiveris về giấy phép thương mại nếu cần.
- **Bẻ khoá phía app**: không tránh được hoàn toàn; giá trị Pro nên nằm nhiều ở phần máy chủ (đồng bộ, OMR, chia sẻ) và
  nội dung (bài học, bài hát).
- **Máy chủ nhà** giữ dữ liệu thanh toán: không lưu số thẻ (nhà cung cấp giữ), chỉ lưu mã đơn; vẫn cần sao lưu, giám sát,
  HTTPS; khi có người trả tiền thật nên chuyển VPS có SLA.
- Chính sách cửa hàng (Play / App Store) thay đổi và thu phí 15–30 % → giá trên store có thể khác giá web.

### Câu hỏi mở

- Đăng ký kinh doanh / hoá đơn điện tử để nhận thanh toán ở Việt Nam (chặn L3).
- Giá cụ thể (VND / USD) cho tháng / năm / mua đứt.

## Kế hoạch: thông báo (đã làm N1–N3, lập 2026-11-23)

### Trạng thái (2026-11-23)

- **N1 xong (chưa phát hành)**: migration 12 (`notifications`, `broadcasts`, `broadcast_reads`), `account/notify.rs`
  (hộp thư, `emit` có dedupe, tin quản trị: đối tượng theo gói / email xét lúc đọc, hẹn giờ, hết hạn, thu hồi, gửi thử
  cho chính người soạn), xuất dữ liệu có thông báo, dọn tin cá nhân sau 90 ngày. CMS: tab **Notifications** trong
  "PiEm · Quản trị" (quyền mới `Send notifications` — mặc định chỉ Super Admin, gán thêm cho vai trò khác trong Settings
  → Roles). App: chuông 🔔 ở thanh bên (máy tính) / thanh trên (điện thoại) có số chưa đọc, hộp thư trượt từ phải,
  bấm tin → đọc + mở rộng, nút hành động điều hướng (bài học, khoá học, bài hát, lớp, Cài đặt, bảng nâng cấp kèm mã, link).
- Kiểm chứng: 4 test đơn vị + 6 test tích hợp (`tests/notifications.rs`); build trang admin Strapi; E2E máy chủ cục bộ
  + Edge headless (desktop 1280 và điện thoại 412): 4 tin → số 4, đọc một tin → 3, nút "Mở bài học" sang đúng bài,
  tiếng Anh dùng bản dịch của tin, đọc hết → 0, ẩn tin.
- **N2 xong (chưa phát hành)**: `tauri-plugin-notification` (desktop + Android, quyền `notification:default`; web gọi
  thẳng `plugin:notification|…` qua `@tauri-apps/api`, không thêm gói npm). Migration 13 `notification_prefs` +
  `GET/PUT /api/me/notification-prefs` (lịch luyện tập: thứ + giờ; nhắc giữ chuỗi: bật/tắt + giờ — đồng bộ theo tài
  khoản, bản sửa sau thắng); cờ "Nhắc trên thiết bị này" chỉ ở máy (mặc định bật trên Android, tắt nơi khác).
  `notify/plan.ts` lập nhắc 7 ngày (hôm nay đã đạt mục tiêu → không nhắc tập hôm nay; nhắc chuỗi chỉ hôm nay / ngày mai
  vì bỏ một ngày là đứt chuỗi); `notify/local.ts`: Android hẹn bằng AlarmManager (plugin tự hẹn lại sau khởi động máy;
  không có quyền báo thức chính xác thì `setAndAllowWhileIdle`, lệch vài phút), máy tính / trình duyệt hẹn giờ trong
  app và tới giờ thì xét lại tiến độ. Cài đặt → **Thông báo** (bật + xin quyền, giờ nhắc chuỗi, chọn ngày + giờ tập,
  gửi thử). Máy chủ: lưu tiến độ mà chuỗi kết thúc hôm nay chạm 7 / 30 / 100 / 365 → tin chúc mừng vào hộp thư (dedupe
  theo ngày bắt đầu chuỗi).
- Kiểm chứng N2: 2 test tích hợp mới (cài đặt nhắc, mốc chuỗi) + 1 test đơn vị; 8 tình huống của `planReminders`
  (esbuild + node); E2E Edge headless: bật nhắc → lịch lên máy chủ, gửi thử hiện thông báo, nhắc lịch luyện tập bật
  đúng phút đã đặt khi tab mở; giao diện vi / en / điện thoại. `cargo build -p piem-desktop` + `licenses.mjs --check` qua.
  **Chưa thử trên Android thật**: hẹn 2 phút → tắt app → nhận; khởi động lại máy → vẫn nhận; Android 13+ hỏi quyền.
- **N3 xong (chưa phát hành)** — "lịch học" làm theo giả định: buổi học do giáo viên đặt cho lớp. Migration 14
  (`notifications.email_state`, `class_sessions`); `schedule.rs` (lịch một lần / hằng tuần tới ngày, nghỉ từng buổi,
  `/api/me/schedule`); `events.rs` (mọi câu chữ tin sự kiện, vi + en); `notify::run_jobs` mỗi phút: nhắc buổi học ≤ 60
  phút, bài giao ≤ 24 giờ chưa xong, Pro / dùng thử còn 3 / 1 ngày / vừa hết, rồi gửi email đang chờ (mẫu
  `mail_templates::notice`). Gắn sự kiện: giao bài, rời / lưu trữ / xoá lớp, vào lớp, lịch học, thanh toán, hoàn tiền,
  cấp Pro, máy mới, đổi mật khẩu, mời sửa chung, gỡ link. Cài đặt nhắc thêm `emailClasses` (Cài đặt → Thông báo →
  "Email về lớp học"). App: trang lớp của giáo viên có **Lịch học** (thêm / sửa / nghỉ buổi / bỏ), trang Lớp học có
  **Buổi học tới**; máy tự nhắc 30 phút trước buổi học (Android hẹn sẵn, nơi khác khi app mở); hộp thư có nhãn nhóm
  (Lớp học, Tài khoản, Bảo mật…); học trò bấm tin lớp → trang Lớp học. Chính sách quyền riêng tư (vi + en) thêm thông
  báo, cài đặt nhắc, lịch học, các thư Resend gửi.
- Sửa lỗi có từ trước: mở app thẳng vào trang một lớp (route đã lưu) làm **đăng xuất** người dùng — request gửi trước
  khi phiên nạp xong bị 401 rồi `api.ts` bỏ phiên. Giờ chỉ bỏ phiên khi request đó có mang phiên; trang lớp chờ đăng nhập.
- Kiểm chứng N3: 5 test tích hợp (`tests/events.rs`: sự kiện lớp + cài đặt email, lịch học CRUD + `/api/me/schedule` +
  nhắc 60 phút một lần, bài sắp hạn chỉ cho học trò chưa xong, gói hết hạn 3/1/0 + email, máy mới / mật khẩu / cấp Pro)
  + test đơn vị (lặp tuần, nhãn thiết bị, mẫu thư); `planReminders` thêm 2 tình huống buổi học; E2E Edge hai tài khoản:
  giáo viên thêm lịch qua form + nghỉ một buổi, học trò thấy "Buổi học tới", nhận 3 tin, bấm "Mở lớp học" về trang Lớp
  học; điện thoại 412 px.
- Firebase: dự án `piem-515609`, khoá tài khoản dịch vụ `piem-fcm-sender` đã chép lên Pi
  (`~/piem-web/secrets/fcm-service-account.json`, chưa gắn vào container); `google-services.json` chưa tải về.

### N4–N5 (phát hành trong 0.7.11 / Android 1.0.6 — commit 748fa6a; cập nhật 2026-11-23)

- **Đã phát hành** (server + web production chạy bản này): server Web Push (VAPID), API đăng ký/huỷ subscription trình duyệt,
  service worker nhận và mở tin; hàng đợi gửi push cho tin cá nhân và broadcast; nội dung mới từ CMS phát sinh tin sau khi
  publish; nhắc quay lại sau 3/7 ngày; tổng kết tuần cho học trò và giáo viên; email nhắc Pro/dùng thử ở mốc còn 3 ngày,
  còn 1 ngày và vừa hết hạn. Cảnh báo còn 1 ngày có cả tin trong hộp thư và email.
- **Chưa triển khai — FCM native Android**: chưa có `google-services.json`, Gradle/Firebase Messaging, dịch vụ nhận tin và
  cầu nối lấy token/đăng ký token từ app. Backend có endpoint và sender FCM HTTP v1, nhưng chưa thể gửi tới app Android;
  file service-account trên Pi cũng chưa được mount vào container. Không đưa khoá Firebase vào git.
- **Chưa xác minh trên môi trường thật**: chưa cấu hình/kiểm tra VAPID production, chưa thử push khi trình duyệt đóng,
  chưa thử FCM Android; Web Push hiện mới kiểm tra kiểu dữ liệu/build, không thay cho kiểm thử end-to-end với trình duyệt
  và subscription thật.
- **N5 cần hoàn thiện trước khi coi là hoàn tất**:
  - Tổng kết tuần đang được xét mỗi phút và dựa vào dedupe để tránh gửi trùng, chưa có cổng chạy đúng một lần/tuần.
  - Tổng kết giáo viên có thể đếm trùng học trò và số phút khi một học trò ở nhiều lớp.
  - ~~Tin nội dung mới gom mọi ID lồng nhau, mỗi người một dòng, mở URL web~~ — **đã sửa, chưa commit / deploy** (server
    production vẫn chạy bản cũ): chỉ tính `songs[].id` + `courses[].units[].lessons[].id` mới; tạo **một** tin quản trị
    chung (`update`, mọi người, 14 ngày, `created_by = system:content`, thu hồi được ở tab Notifications), mã tin cố định
    theo phiên bản (phát hành lại không trùng), tối đa một tin / 24 giờ (`announced: "cooldown"` trong phản hồi publish —
    bài mới trong khoảng chờ không được báo riêng); đúng một bài mới → bấm tin mở bài đó. Test:
    `new_content_is_one_shared_notice_with_cooldown`, `events::tests::content_new_texts_and_action`. Còn thiếu: cờ bật/tắt
    "Thông báo khi xuất bản" trên mục CMS.
- **Tài liệu còn thiếu**: cập nhật README server và chính sách quyền riêng tư vi/en về Web Push/FCM, subscription, nhắc quay lại,
  tổng kết tuần và tin nội dung mới.
- **Kiểm thử**: `cargo test -p piem-server` pass (65 test) và `npm --prefix web run typecheck` pass ngày 2026-11-23.
  Chưa có kiểm thử tích hợp chuyên biệt cho đăng ký/huỷ push, xoá subscription hỏng, các nhắc N5,
  cũng chưa kiểm chứng gửi push thực tế.

### Hiện trạng

- N1–N5 đã phát hành (0.7.11 / Android 1.0.6). N4 chỉ hoàn chỉnh cho trình duyệt khi server production được cấu hình
  VAPID; FCM native Android chưa hoàn chỉnh. Xem mục **N4–N5** ở trên để biết các phần còn thiếu.
- Các nội dung dưới đây mô tả thiết kế ban đầu; nếu khác với mục trạng thái N1–N5 mới nhất thì ưu tiên trạng thái mới.

### Loại thông báo

Ưu tiên: **P0** = người dùng yêu cầu, **P1** = nên có ngay đợt đầu, **P2** = làm sau.

| Nhóm | Loại | Người nhận | Nguồn | Kênh mặc định | Ưu tiên |
|---|---|---|---|---|---|
| Quản trị | Tin từ PiEm: tin tức / cập nhật / bảo trì / khuyến mãi (hẹn giờ, chọn đối tượng) | theo bộ lọc | CMS | hộp thư + đẩy; email tuỳ chọn | P0 |
| Luyện tập | Nhắc theo **lịch luyện tập** (người dùng chọn thứ + giờ) | bản thân | máy | OS | P0 |
| Luyện tập | **Giữ chuỗi**: tới giờ nhắc (mặc định 20:00) chưa đạt mục tiêu ngày, chuỗi ≥ 1 → "còn X phút để giữ chuỗi N ngày" | bản thân | máy | OS | P0 |
| Luyện tập | Mốc chuỗi 7 / 30 / 100 / 365 ngày (chúc mừng) | bản thân | máy | hộp thư | P1 |
| Luyện tập | Quay lại sau 3 và 7 ngày không tập (tối đa 2 lần mỗi lần bỏ tập, rồi im) | bản thân | máy chủ | đẩy | P2 |
| Luyện tập | Tổng kết tuần (phút, bài xong, chuỗi) — tối Chủ nhật | bản thân | máy chủ | hộp thư; email tuỳ chọn | P2 |
| Lớp học | **Lịch học**: nhắc buổi học trước 60 phút (+ tối hôm trước nếu buổi sáng) | học trò + GV | máy chủ | OS + hộp thư | P0 |
| Lớp học | Buổi học bị đổi giờ / huỷ | học trò | máy chủ | hộp thư + đẩy | P0 |
| Lớp học | Có bài giao mới | học trò | máy chủ | hộp thư + đẩy + email | P1 |
| Lớp học | Bài giao còn 24 giờ tới hạn mà chưa xong | học trò | máy chủ | hộp thư + đẩy | P1 |
| Lớp học | Học trò mới vào lớp; tổng kết tuần của lớp (ai chưa tập, bài nào trễ) | GV | máy chủ | hộp thư | P2 |
| Lớp học | Bị xoá khỏi lớp / lớp bị lưu trữ | học trò | máy chủ | hộp thư | P1 |
| Tài khoản | Dùng thử / Pro còn 3 ngày, còn 1 ngày, đã hết hạn | bản thân | máy chủ | hộp thư + đẩy + email | P1 |
| Tài khoản | Thanh toán thành công / hoàn tiền / được cấp Pro / đổi mã khuyến mãi | bản thân | máy chủ | hộp thư (email đã có) | P1 |
| Tài khoản | Đăng nhập trên thiết bị mới; đổi mật khẩu | bản thân | máy chủ | hộp thư + email | P1 |
| Tài khoản | Lượt OMR tháng còn ≤ 20 % / đã hết | bản thân | máy chủ | hộp thư | P2 |
| Sáng tác | Được mời cùng sửa bài (email đã có) | người được mời | máy chủ | hộp thư | P1 |
| Sáng tác | Link chia sẻ bị gỡ do báo cáo vi phạm | chủ bài | máy chủ | hộp thư + email | P1 |
| Nội dung | Khoá học / bài hát mới (biên tập bật "Thông báo khi xuất bản" trên mục CMS) | theo bộ lọc | CMS | hộp thư + đẩy | P2 |

Không làm thành thông báo: bản app mới (đã có màn cập nhật), OMR xong (người dùng đang đứng chờ).

### Kênh gửi

1. **Hộp thư trong app** (chuông 🔔 + số chưa đọc): mọi nền tảng, là nguồn sự thật; mọi loại đều vào đây trừ nhắc
   luyện tập / giữ chuỗi (thuần thời điểm, quá hạn là vô nghĩa).
2. **Thông báo hệ thống (OS)**:
   - **Android**: `tauri-plugin-notification` — hẹn giờ cục bộ (AlarmManager), chạy cả khi app tắt, không cần mạng.
     Kênh Android riêng: "Nhắc luyện tập", "Lớp học", "Tin từ PiEm" (người dùng tắt từng kênh trong cài đặt máy).
     Android 13+ xin quyền `POST_NOTIFICATIONS` lúc người dùng bật nhắc (không xin ngay khi mở app).
   - **Desktop**: cùng plugin, chỉ khi app đang mở (chưa có khay hệ thống / tự chạy cùng máy — không thêm ở đợt này).
   - **Web**: Notification API khi tab mở; khi tab đóng thì nhờ Web Push (mục 3).
3. **Đẩy từ máy chủ** (cho tin từ quản trị, sự kiện lớp học, tài khoản khi app đang tắt):
   - Web Push (VAPID) + service worker chỉ làm việc nhận push (`web/public/sw.js`, không cache offline để khỏi đụng cơ
     chế cập nhật bằng `version.json`). iPhone chỉ nhận khi đã "Thêm vào màn hình chính".
   - Android: **FCM** — cần dự án Firebase + `google-services.json` + plugin Kotlin nhỏ lấy token / nhận tin (Tauri
     chưa có plugin push chính thức). Chưa có FCM thì Android vẫn có nhắc cục bộ, còn tin quản trị hiện khi mở app.
   - Desktop: không push; mở app thì lấy hộp thư, tin chưa xem có cờ `os` thì bật toast.
4. **Email**: chỉ cho tin quan trọng, thưa (hết hạn Pro, bài giao mới, thiết bị mới, link bị gỡ, tổng kết tuần nếu bật).
   Dùng lại `mail_templates.rs`.

**Nguyên tắc chống trùng / chống phiền**: mỗi loại có đúng một nguồn bật thông báo OS cho mỗi thiết bị — nhắc theo giờ
(lịch luyện tập, giữ chuỗi, buổi học) do **máy tự hẹn** trên Android / desktop, máy chủ chỉ đẩy các loại này tới đăng ký
**web**. Nhắc luyện tập / giữ chuỗi bật theo thiết bị ("Nhắc trên thiết bị này"; mặc định bật trên Android, tắt trên
desktop). Giờ yên lặng 22:00–07:00 (tin đẩy dời tới 07:00). Tối đa 1 nhắc luyện tập + 1 nhắc chuỗi / ngày; tin quản
trị loại khuyến mãi tối đa 1 / ngày / người. Tin **khuyến mãi** cần đồng ý riêng (mặc định tắt đẩy / email, vẫn vào
hộp thư) — Nghị định 91/2020 về tin nhắn quảng cáo; tin **dịch vụ** (bảo trì, điều khoản) luôn gửi.

### Mô hình dữ liệu (migration 12)

- `users` thêm `lang` (`vi`/`en`, app gửi khi đổi ngôn ngữ / đăng nhập) và `tz` (IANA, mặc định `Asia/Ho_Chi_Minh`).
- `notifications(id, user_id, kind, title, body, data JSON, dedupe_key, created, read_at, expires)` — tin cá nhân;
  `UNIQUE(user_id, dedupe_key)` để job chạy lại không gửi trùng (vd `pro_expiry_3d:<expires>`, `due24:<assignment>`).
  Dọn sau 90 ngày trong `purge()`.
- `broadcasts(id, kind news|update|maintenance|promo, title_vi, body_vi, title_en, body_en, action JSON, image_url,
  audience JSON, send_at, expires_at, push, email, status scheduled|sending|sent|cancelled, created_by, created,
  sent_at, recipients, reads)` + `broadcast_reads(broadcast_id, user_id, read_at)`. Hộp thư = tin cá nhân ∪ broadcast
  khớp đối tượng **lúc đọc** (người mới đăng ký / vừa lên Pro vẫn thấy tin còn hạn) — không nhân bản N dòng.
  Đối tượng: tất cả / Free / dùng thử / Pro / thành viên lớp X / danh sách email / nền tảng (web · desktop · Android,
  theo phiên gần đây).
- `notification_prefs(user_id, data JSON, updated)`: bật/tắt theo loại × kênh, giờ yên lặng, giờ nhắc chuỗi, **lịch
  luyện tập** `{ days: [1..7], time: "19:00" }` — đồng bộ giữa máy, máy chủ dùng cho web push.
- `push_subscriptions(id, user_id, device_id, platform web|android, endpoint, p256dh, auth, created, last_ok, fails)`;
  410 / `UNREGISTERED` → xoá.
- `class_sessions(id, class_id, starts_at, duration_min, repeat_weekly, until, title, note, cancelled_dates JSON,
  created, updated)` — **lịch học** của lớp.
- Xoá tài khoản xoá dây chuyền mọi bảng trên; `GET /api/me/export` thêm `notificationPrefs`, `notifications`.

### API

| | |
|---|---|
| `GET /api/notifications?before=&limit=` | `{ items, unread }` (gộp tin cá nhân + broadcast, mới → cũ) |
| `POST /api/notifications/read` `{ ids? , all? }` · `DELETE /api/notifications/{id}` | đánh dấu đọc / ẩn |
| `GET/PUT /api/me/notification-prefs` | cài đặt thông báo + lịch luyện tập |
| `GET /api/push/config` · `POST/DELETE /api/push/subscriptions` | khoá VAPID công khai; đăng ký / huỷ đẩy |
| `GET/POST /api/classes/{id}/sessions` · `PATCH/DELETE …/sessions/{sid}` | lịch học (GV sửa, học trò xem) |
| `GET /api/me/schedule?from=&to=` | buổi học của mọi lớp mình học / dạy (app dùng để hẹn nhắc cục bộ) |
| `GET/POST /api/admin/broadcasts` · `POST …/{id}/cancel` · `POST …/audience-count` · `POST …/{id}/test` | quản trị |

### Máy chủ

- Module `account/notify/`: `store.rs` (hộp thư, dedupe), `prefs.rs`, `push.rs` (Web Push: ký VAPID bằng
  `jsonwebtoken` ES256 + mã hoá aes128gcm; FCM HTTP v1: JWT tài khoản dịch vụ → OAuth token, dùng `reqwest` đã có),
  `jobs.rs`, `texts.rs` (câu vi/en, như `mail_templates.rs`).
- Hàm `notify::emit(c, user_id, kind, params, dedupe_key)` gọi từ chỗ sự kiện xảy ra: giao bài (`classes.rs`), đổi /
  huỷ buổi học, thanh toán (`billing.rs`), cấp Pro / mã KM (`admin.rs`), mời sửa (`share.rs`), gỡ link, đăng nhập thiết
  bị mới (`auth.rs` — `device_id` chưa từng thấy), đổi mật khẩu. Ghi trong cùng transaction; gửi đẩy / email sau commit
  (không chặn phản hồi, như email mời sửa hiện nay).
- `spawn_notify()` tick mỗi phút: broadcast tới giờ → đẩy theo lô; buổi học sắp tới; bài giao còn 24 h chưa xong
  (dùng `summarize`); Pro / dùng thử sắp hết; với đăng ký web: nhắc lịch luyện tập + giữ chuỗi theo `tz` của người
  dùng. Test dùng `advance_clock` sẵn có.
- Biến môi trường mới: `PIEM_VAPID_PRIVATE` (+ public suy ra), `PIEM_VAPID_SUBJECT` (mailto liên hệ của dự án),
  `PIEM_FCM_SERVICE_ACCOUNT` (đường dẫn JSON). Thiếu biến nào thì kênh đó tắt, server vẫn chạy (như reCAPTCHA).

### CMS

- Tab **Notifications** trong trang "PiEm · Quản trị" (plugin `piem-admin`, chuyển tiếp `/api/admin/broadcasts*`),
  quyền mới `notify` (mặc định Super Admin + vai trò được gán). Không làm content-type: gửi tin là hành động có hiệu lực
  ngay, cần đếm đối tượng và ghi `admin_logs` theo người thao tác.
- Form: loại tin, tiêu đề / nội dung vi + en (en trống thì dùng vi), ảnh, hành động (không / mở màn trong app — chọn từ
  danh sách: nâng cấp, bài học, bài hát, lớp học — / mở URL), đối tượng + **số người nhận dự kiến**, gửi ngay / hẹn
  giờ, kênh (hộp thư luôn có; đẩy; email — cảnh báo khi chọn), **Gửi thử cho tôi**. Danh sách đã gửi: trạng thái, số
  người nhận, số đã đọc, huỷ tin đang hẹn.
- P2: trường `notify_on_publish` trên `course` / `song` → `cms.mjs release` gửi kèm → máy chủ tạo broadcast một lần
  (dedupe theo mã mục).

### App (web/src)

- `notify/` : `store.ts` (lấy hộp thư khi mở app, khi cửa sổ được focus, mỗi 5 phút; số chưa đọc), `InboxPanel.tsx`
  (chuông ở thanh trên + trang thư viện; bấm tin → điều hướng theo `action`), `local.ts` (lập lịch nhắc cục bộ),
  `push.ts` (đăng ký Web Push / FCM).
- `platform`: thêm `notifications: { permission(), request(), show(), schedule(id, at, …), cancel(ids) }` — Tauri qua
  `@tauri-apps/plugin-notification`, trình duyệt qua Notification API + service worker.
- `local.ts` tính lại lịch khi: mở app, đạt mục tiêu ngày (huỷ nhắc chuỗi hôm nay), đổi cài đặt, tải `/api/me/schedule`.
  Android hẹn trước 7 ngày (mỗi lần mở app hẹn lại); desktop dùng timer khi app mở.
- **Cài đặt → Thông báo**: bật trên thiết bị này (xin quyền), lịch luyện tập (chọn thứ + giờ), nhắc giữ chuỗi (giờ),
  giờ yên lặng, bật/tắt theo nhóm (Lớp học / Tài khoản / Tin từ PiEm / Khuyến mãi), email.
- Lớp học: GV thêm / sửa / huỷ buổi học (một lần hoặc hằng tuần) ở trang lớp; học trò thấy "Buổi học tới" ở trang chủ.
- Gửi `lang` / `tz` lên máy chủ (`PATCH /api/me`) khi đăng nhập và khi đổi ngôn ngữ.
- Popup chiến dịch giữ nguyên; sau này có thể gộp vào broadcast (cờ "hiện popup").
- Mọi chuỗi mới qua `t('…')` + `en.ts`.

### Tauri

- `tauri-plugin-notification` (Rust + JS), quyền `notification:default` trong `capabilities/default.json`.
- Android: `POST_NOTIFICATIONS`; Android 14 hạn chế báo thức chính xác → chấp nhận lệch vài phút (không xin
  `SCHEDULE_EXACT_ALARM`). Phải thử: thông báo đã hẹn còn sau khi khởi động lại máy không — không thì hẹn lại khi mở app.
- Đổi plugin native → cần APK mới (Android 1.1.0) và bản desktop mới (0.8.0).

### Lộ trình

| Bước | Nội dung | Kiểm chứng |
|---|---|---|
| **N1** | Migration 12, hộp thư + `emit`, broadcast + tab CMS (chỉ hộp thư), chuông trong app | Test tích hợp đối tượng / hẹn giờ / dedupe; CMS gửi → app web + desktop + Android thấy tin khi mở |
| **N2** | Plugin notification, Cài đặt → Thông báo, lịch luyện tập, nhắc giữ chuỗi, mốc chuỗi | Android: hẹn 2 phút, tắt app, khởi động lại máy; đạt mục tiêu → hôm đó không nhắc |
| **N3** | Lịch học lớp + nhắc buổi học, bài giao mới / sắp hạn, sự kiện tài khoản / sáng tác (+ email) | Test với `advance_clock`; E2E hai tài khoản GV / học trò |
| **N4** | Web Push + FCM, đẩy broadcast, nhắc theo giờ cho web, giờ yên lặng | Tab đóng vẫn nhận; Android app tắt vẫn nhận tin CMS; token hỏng bị xoá |
| **N5** | Quay lại sau X ngày, tổng kết tuần (học trò, GV), tin nội dung mới từ CMS, thống kê đã đọc | — |

Phát hành: N1 chỉ cần server + CMS + bản web (app cũ không có chuông vẫn chạy). N2 trở đi cần desktop 0.8.0 + Android
1.1.0. Trước migration: sao lưu `piem.db*`; trước đổi CMS: `pg_dump`. Cập nhật `legal/privacy.*.md` (token đẩy, cài
đặt thông báo, email nhắc) trước N3.

### Câu hỏi mở

- "Lịch học" = buổi học do giáo viên đặt cho lớp (giả định của kế hoạch này) hay kế hoạch học cá nhân (đã có trong
  "lịch luyện tập")?
- Tạo dự án Firebase cho FCM (cần để Android nhận tin quản trị khi app tắt)?
- Email cho nhắc học (bài giao mới, tổng kết tuần) bật mặc định hay để người dùng tự bật?

## Rủi ro

- **Chất lượng OMR**: PDF xuất từ phần mềm nhận tốt, scan khá, ảnh chụp kém → thử sớm ở Phase 0.
- **Ngón tay trông thiếu tự nhiên**: phụ thuộc thuật toán gán ngón; tay cách điệu giảm kỳ vọng; cho sửa ngón.
- **Độ trễ âm thanh**: tai nghe Bluetooth 150–250 ms → bù bằng `outputLatency` + slider hiệu chỉnh.
- **License**: Audiveris AGPL-3.0 (gọi như chương trình riêng); AutoPiano GPL-3.0 chỉ tham khảo ý tưởng, không chép code.
