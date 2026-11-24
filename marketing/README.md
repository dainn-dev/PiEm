# PiEm — Chiến lược marketing (bản 11/2026)

Bộ nội dung trong thư mục này:

| File | Dùng để |
|---|---|
| [video-scripts.md](video-scripts.md) | 30 kịch bản video ngắn TikTok / Reels / Shorts |
| [facebook-posts.md](facebook-posts.md) | 15 bài Facebook (group + page) và 5 tin Zalo |
| [outreach.md](outreach.md) | Mẫu tin nhắn / email cho giáo viên, trung tâm, cửa hàng đàn, creator + bảng theo dõi đối tác |
| [google-play-listing.md](google-play-listing.md) | Bản nháp trang Google Play + các quyết định còn mở |
| [seasonal-campaigns.md](seasonal-campaigns.md) | Lịch chiến dịch 12/2026 – 9/2027, kế hoạch Black Friday ngay bây giờ |
| [ads-starter.md](ads-starter.md) | Kế hoạch quảng cáo trả phí thử nghiệm (khi đã có số liệu) |

---

## 1. Sự thật về sản phẩm (chỉ nói những điều này)

Mọi nội dung marketing phải khớp với danh sách dưới đây. Không thêm tính năng, lời chứng thực, số người dùng hay giải thưởng.

- **Là gì:** app học piano cho người mới bắt đầu, tiếng Việt, "học như chơi game": đàn 3D 88 phím, **bàn tay ảo** chỉ đúng ngón, **nốt rơi** xuống đúng phím (tay phải xanh dương, tay trái cam), bật bản nhạc khi muốn tập đọc nốt.
- **Chấm điểm khi đàn:** đàn MIDI cắm USB (Windows, macOS) hoặc **micro của máy** — dùng được với **đàn cơ / đàn không cắm dây**. Chế độ **Chờ phím**: bấm đúng mới đi tiếp. Chưa có đàn vẫn học được bằng bàn phím máy tính / chạm màn hình.
  - Micro: chính xác nhất ở Chờ phím / Luyện tập, cần phòng yên tĩnh, nên đeo tai nghe; nốt rất trầm và nốt lặp rất nhanh còn kém. Âm thanh xử lý trên máy, không ghi lại, không gửi đi.
  - Android: **chưa** nhận đàn MIDI USB → dùng micro hoặc chạm. Chưa có nhận dạng PDF trên Android.
- **2 khoá học, 64 bài:** **Solo** (8 chương, "từ phím đầu tiên tới Für Elise") và **Đệm hát** (6 chương, hợp âm tay trái, app phát giai điệu như người hát). Không cần biết nhạc lý. Mỗi bài 5–15 phút; đạt 80% là qua bài (sao 80 / 90 / 97%).
- **Mỗi ngày 10 phút:** tab Hôm nay tự trộn khởi động, bài mới, ôn tập, thử thách; chuỗi ngày, nhắc giữ chuỗi.
- **Luyện kỹ năng:** tìm phím, luyện ngón, đọc nốt, tiết tấu, hợp âm & quãng, chuỗi & gam, luyện tai (thử thách 60 giây · 3 mạng).
- **25 bài hát + Tutor:** giai điệu thiếu nhi, dân ca, cổ điển (đều là giai điệu public domain). Tutor chia bài thành tầng (giai điệu, bè trầm, hợp âm, hai tay), học theo bước Nghe → Chờ phím → 60% tốc độ → đúng tốc độ. Có lặp A–B, chỉnh tốc độ, máy gõ nhịp.
- **Sáng tác:** thu bằng đàn MIDI, sửa nốt trên khuông / piano roll, thêm bè, hợp âm, lời; xuất WAV / PDF / MIDI / MusicXML; chia sẻ bằng link, mời sửa chung. PDF → bản nhạc (bản desktop).
- **Lớp học:** giáo viên mở lớp (mã 6 ký tự, tối đa 60 học trò), giao bài kèm hạn nộp, xem tiến độ từng em (phút tập, chuỗi ngày, bài đã xong).
- **Nền tảng:** Windows (bộ cài trên web + Microsoft Store), macOS (Apple Silicon + Intel), Android 7.0+ 64-bit (**APK tải từ web**, chưa có trên Google Play). **Chưa có iPhone / iPad.** Web https://piano.dainn.online chỉ để tải app, đăng nhập, mua Pro — **không học trên trình duyệt**.

### Miễn phí vs Pro

| | Miễn phí | Pro |
|---|---|---|
| Đàn 3D, bàn tay ảo, chấm điểm MIDI / micro | ✓ | ✓ |
| Khoá Solo | 4 chương đầu | Cả 8 chương |
| Khoá Đệm hát | Chương 1 | Cả 6 chương |
| Bài hát + Tutor | 11 bài Cơ bản | Cả 25 bài |
| Luyện kỹ năng | Tìm phím, luyện ngón | Cả 7 nhóm |
| Sáng tác nhiều bè, chia sẻ, PDF → bản nhạc (200 trang/tháng) | — | ✓ |
| Đồng bộ tiến độ | ✓ | ✓ (tối đa 3 thiết bị) |

**Giá Pro** (mặc định trong code `apps/server/src/account/billing.rs` và CMS "Bảng giá"): **99.000đ / tháng · 399.000đ / năm (≈33.000đ/tháng, tiết kiệm ~66%) · 999.000đ trọn đời.** Thanh toán chuyển khoản / quét **VietQR** qua PayOS, mở ngay sau khi xác nhận. **Không tự gia hạn.** **Dùng thử Pro 14 ngày miễn phí, không cần thẻ** (1 lần / tài khoản). **Hoàn 100% trong 7 ngày** với lần mua đầu tiên.

**Bài hát miễn phí (Cơ bản):** Ngôi sao lấp lánh, Kìa con bướm vàng (Frère Jacques), Chú cừu của Mary, Dưới ánh trăng, Khúc hoan ca (tay phải), Chèo thuyền nhẹ, Chèo thuyền (Row Row), Cầu Luân Đôn, Bánh nóng, Trang trại ông MacDonald, Bài tập vòng Đô – Fa – Sol.
**Bài Pro:** Ngôi sao lấp lánh (hai tay), Khúc hoan ca (hai tay), Chúc mừng sinh nhật, Jingle Bells, We Wish You a Merry Christmas, Đêm thánh vô cùng, Yankee Doodle, Canon (chủ đề), Minuet Sol trưởng, Für Elise (đoạn đầu), Prelude Đô trưởng (đoạn đầu), các bài tập điệu Pop / Valse / Slow rock.

> **Không hứa nhạc pop / V-pop / nhạc có bản quyền.** Nếu khán giả hỏi "có bài X không?" → trả lời thật: thư viện hiện là giai điệu kinh điển; có thể tự mở file MIDI / MusicXML mình có quyền dùng, hoặc tự soạn trong phần Sáng tác.

**Chương trình giới thiệu (đang làm, chỉ quảng bá khi đã chạy thật):** người giới thiệu và bạn bè đều **+30 ngày Pro** khi bạn bè **mua Pro lần đầu**. Link: `https://piano.dainn.online/?ref=MÃ`. Điều kiện (theo `apps/server/src/account/referral.rs` đang viết): bạn bè phải **tạo tài khoản mới** qua link (web nhớ `ref` 60 ngày); người giới thiệu nhận thưởng tối đa **12 lần / 365 ngày**; người đang có Pro trọn đời không được cộng thêm. Nói đúng các điều kiện này khi quảng bá.

---

## 2. Định vị

> **PiEm là "người kèm đàn" bỏ túi cho người Việt mới học piano: nhìn tay ảo là biết bấm phím nào, đàn thật (kể cả đàn cơ) là được chấm điểm ngay, mỗi ngày 10 phút.**

Khác biệt cần nhắc đi nhắc lại:
1. **Tiếng Việt từ đầu tới cuối** — lộ trình, lý thuyết, Tutor.
2. **Chấm điểm bằng micro trên đàn cơ** — hiếm app làm; người có đàn upright ở nhà không cần mua đàn điện.
3. **Bàn tay ảo 3D** — thấy ngón nào bấm, không chỉ phím nào.
4. **Giá theo kiểu Việt Nam:** VietQR, không tự trừ tiền, có gói trọn đời, dùng thử 14 ngày không cần thẻ.
5. **Đệm hát** — khoá riêng cho người muốn vừa đàn vừa hát.

Giọng văn: thân thiện, cụ thể, không phóng đại. Dùng "bạn". Không "thần tốc", không "đảm bảo chơi được sau X ngày".

## 3. Phân khúc và thông điệp

| Phân khúc | Nỗi đau | Thông điệp chính | Bằng chứng trong app | Kênh chính |
|---|---|---|---|---|
| **Người lớn tự học** (20–40, đi làm, từng muốn học nhưng ngại lớp) | Không có thời gian, sợ nhạc lý, học YouTube rời rạc không biết sai đâu | "10 phút mỗi ngày, có người chấm bài cho bạn" | Tab Hôm nay, chuỗi ngày, Chờ phím, sao 80/90/97% | TikTok, Reels, group "Học piano cho người mới" |
| **Phụ huynh cho con học** (con 6–12) | Học phí lớp cao, con ngại tập ở nhà, bố mẹ không biết nhạc để kèm | "Con tập ở nhà như chơi game, bố mẹ nhìn tiến độ là biết con có tập không" | Nốt rơi, bàn tay ảo, bài thiếu nhi, chuỗi ngày, lớp học của cô | Facebook group phụ huynh, Zalo, giáo viên |
| **Muốn đệm hát** (sinh viên, nhóm hát, nhà thờ, karaoke gia đình) | Muốn đệm hợp âm nhanh, không cần đọc nốt cổ điển | "Học tay trái đệm hợp âm: C – F – G, Pop, Valse, Slow rock" | Khoá Đệm hát (chương 1 miễn phí), app hát giai điệu cho bạn đệm | TikTok, group đệm hát / organ |
| **Nhà có đàn cơ** (đàn mua cho con rồi bỏ, đàn cũ) | Đàn để làm cảnh, không có MIDI | "Đàn cơ nhà bạn cũng được chấm điểm — chỉ cần micro" | Nghe qua micro, tự đo độ lệch chuẩn của đàn | Reels / TikTok demo, group đàn cũ, mua bán đàn |
| **Giáo viên piano / trung tâm** | Học trò không tập ở nhà, khó theo dõi | "Giao bài về nhà, xem học trò tập bao nhiêu phút" | Lớp học: mã lớp, giao bài có hạn, xem tiến độ | Outreach trực tiếp, group giáo viên |

## 4. Kênh

| Kênh | Vai trò | Nội dung | Ưu tiên |
|---|---|---|---|
| **TikTok** | Tiếp cận chính | Video quay màn hình app + quay tay trên đàn thật | ★★★ |
| **Facebook Reels / Page** | Tái dùng video, chăm sóc | Reels như TikTok, bài hướng dẫn, FAQ | ★★★ |
| **Facebook Group** | Lòng tin, chuyển đổi tốt | Bài chia sẻ giá trị, trả lời câu hỏi, link chỉ khi group cho phép | ★★★ |
| **YouTube Shorts** | Tìm kiếm lâu dài | Tái dùng video; thêm vài video dài "Học bài X với PiEm" | ★★ |
| **Zalo** | Phụ huynh, nhóm lớp | Tin nhắn ngắn, giới thiệu qua giáo viên | ★★ |
| **Giáo viên / trung tâm / cửa hàng đàn** | Kênh đối tác, mỗi đối tác mang nhiều người dùng | Xem `outreach.md` | ★★★ |
| **Microsoft Store** | Tìm kiếm tự nhiên trên Windows | Trang Store đã soạn ở `release/store/listing.md` | ★ (thụ động) |
| **Quảng cáo trả phí** | Tăng tốc khi đã biết kênh nào ra đơn | Xem `ads-starter.md` | Sau khi có số liệu |

## 5. Nhịp làm hằng tuần (1 người làm được)

| Ngày | Việc | Thời lượng |
|---|---|---|
| Thứ 2 | Quay 3–4 video trong một buổi (theo `video-scripts.md`), lên lịch đăng | 2 giờ |
| Thứ 2–CN | Đăng **1 video / ngày** lên TikTok + Reels + Shorts (cùng file, đổi caption) | 15 phút/ngày |
| Thứ 3, Thứ 6 | 1 bài Facebook page + 1 bài vào 1–2 group (xoay vòng group, không đăng trùng) | 30 phút |
| Thứ 4 | Outreach: nhắn 10 giáo viên / trung tâm / cửa hàng, follow-up danh sách cũ | 1 giờ |
| Thứ 5 | Trả lời bình luận, inbox; ghi câu hỏi hay gặp → ý tưởng video tuần sau | 30 phút |
| Thứ 7 | Live ngắn hoặc video dài YouTube (2 tuần / lần) | 1 giờ |
| Chủ nhật | Xem số liệu tuần (bảng KPI dưới), chọn 2 video tốt nhất để làm lại biến thể | 30 phút |

Quy tắc: **trả lời mọi bình luận trong 24 giờ**; bình luận hỏi "có bài X không" → trả lời thật, gợi ý bài tương tự có trong app.

## 6. KPI

Đo bằng Umami tự host (`web/src/analytics.ts`: ẩn danh, giữ `utm_*` lần đầu vào trang trong 60 ngày) + đơn hàng trong CMS. Tuần đầu lấy làm mốc, sau đó đặt mục tiêu tăng theo %.

| Tầng | Chỉ số | Nguồn | Xem |
|---|---|---|---|
| Tiếp cận | Lượt xem video, lượt xem trung bình (% xem hết), follower mới | TikTok / Meta / YouTube Studio | Tuần |
| Quan tâm | Lượt vào landing theo `utm_source` / `utm_campaign` | Umami | Tuần |
| Tải | Lượt bấm tải app (theo nền tảng) / lượt vào trang | Umami | Tuần |
| Kích hoạt | Tài khoản mới; % xong bài 1 khoá Solo | Server / Umami | Tuần |
| Dùng thử | Số lượt bật dùng thử 14 ngày | Server (`/api/license/trial`) | Tuần |
| Doanh thu | Số đơn đã thanh toán theo gói; % dùng thử → mua; doanh thu theo kênh | CMS đơn hàng + UTM | Tuần / tháng |
| Giữ chân | % người dùng còn tập sau 7 ngày (chuỗi ngày) | Server tiến độ | Tháng |
| Đối tác | Số giáo viên mở lớp; số học trò trong lớp; số mã đối tác được đổi | Server classes / promo_redemptions | Tháng |
| Giới thiệu | Số link `?ref=` được dùng; số bạn bè mua lần đầu | Server (khi tính năng xong) | Tháng |

Ngưỡng tham khảo cho video: xem hết ≥ 30% là tốt; lượt chia sẻ / lưu > lượt thích × 5% là nội dung đáng làm biến thể.

## 7. Quy ước UTM

Mọi link ra ngoài đều gắn UTM. Landing giữ lại `utm_*`, `ref`, `mode` và bỏ các tham số khác.

| Tham số | Giá trị |
|---|---|
| `utm_source` | `tiktok` · `facebook` · `youtube` · `zalo` · `teacher` · `store` (thêm `shop`, `creator` nếu cần tách) |
| `utm_medium` | `bio` (link trong hồ sơ) · `video` · `post` · `group` · `comment` · `message` · `partner` · `listing` · `paid` |
| `utm_campaign` | `evergreen` · `bf2026` · `noel2026` · `tet2027` · `8-3-2027` · `1-6-2027` · `he2027` · `khaigiang2027` · `teacher-<tên>` · `shop-<tên>` |
| `utm_content` (tuỳ chọn) | mã kịch bản, vd `v07`, hoặc biến thể quảng cáo `a1-hook2` |

Viết thường, không dấu, nối bằng `-`. Giữ một bảng (Google Sheet) ghi mọi link đã phát.

Ví dụ:

```
Bio TikTok:        https://piano.dainn.online/?utm_source=tiktok&utm_medium=bio&utm_campaign=evergreen
Video Black Friday: https://piano.dainn.online/pricing?utm_source=tiktok&utm_medium=video&utm_campaign=bf2026&utm_content=v05
Bài group FB:       https://piano.dainn.online/download?utm_source=facebook&utm_medium=group&utm_campaign=evergreen
YouTube mô tả:      https://piano.dainn.online/download?utm_source=youtube&utm_medium=video&utm_campaign=evergreen&utm_content=fur-elise
Tin Zalo:           https://piano.dainn.online/?utm_source=zalo&utm_medium=message&utm_campaign=tet2027
Giáo viên Lan:      https://piano.dainn.online/download?utm_source=teacher&utm_medium=partner&utm_campaign=teacher-co-lan
Trang Store:        https://piano.dainn.online/?utm_source=store&utm_medium=listing&utm_campaign=evergreen
Giới thiệu + UTM:   https://piano.dainn.online/?ref=MA123&utm_source=zalo&utm_medium=message&utm_campaign=referral
```

Link dài → dùng trình rút gọn có thống kê, nhưng **đích cuối phải còn nguyên UTM**.

## 8. Việc cần làm trước khi chạy mạnh

- [ ] Bật Umami trên máy chủ (build với `VITE_UMAMI_WEBSITE_ID`) — sự kiện đã gắn sẵn: `download`, `signup`, `login`, `checkout_start`, `purchase`, `app_open`, `upgrade_view`, `lesson_complete` (xem deploy/pi/README.md → Thống kê). Sửa chính sách quyền riêng tư trước khi bật.
- [ ] Có link Microsoft Store chính thức để đưa vào bài.
- [ ] Chương trình giới thiệu chạy thật rồi mới quảng bá (tới lúc đó chỉ nói "sắp có").
- [ ] Chụp sẵn bộ ảnh / clip gốc: đàn 3D, bàn tay ảo, Chờ phím, bảng điểm, micro trên đàn cơ, lớp học.
- [ ] Không gắn Meta Pixel / TikTok Pixel lên landing khi chưa sửa Chính sách quyền riêng tư (hiện cam kết "không quảng cáo, không đo lường mặc định; nếu có thì tự vận hành, ẩn danh").

## Quay video demo tự động

`node scripts/record-demo.mjs --list` liệt kê cảnh quay (`demo-song`, `slow-practice`, `wait-mode`, `free-play`,
`library`). `--all` quay hết, khung dọc 1080×1920 (thêm `--landscape` cho 16:9, `--lang en` cho tiếng Anh). Ra
`marketing/videos/*.mp4` (có tiếng đàn, H.264) + 2 ảnh bìa mỗi cảnh. Edge sẽ mở một cửa sổ trong lúc quay — để yên,
đừng thu nhỏ. Thêm chữ / giọng đọc theo `video-scripts.md` bằng CapCut. Thư mục `videos/` không đưa vào git.
