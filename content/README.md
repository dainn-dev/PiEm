# Nội dung học PiEm

Thư mục này là **ảnh chụp nội dung đã xuất bản** trong CMS Strapi/PostgreSQL: mỗi khoá học một tệp
`courses/<mã>.json`, mỗi bài hát một tệp `songs/<mã>.json`. Không sửa tay sau khi đã dùng CMS — sửa trong Strapi rồi
`node scripts/cms.mjs release` (lệnh này ghi đè thư mục). Quy trình triển khai: `deploy/pi/README.md` →
*Nội dung học + CMS Strapi/PostgreSQL*.

```sh
node scripts/cms.mjs validate   # kiểm tra content/ (lỗi → dừng)
node scripts/cms.mjs build      # dựng bundled.json (đóng vào app, chỉ phần miễn phí) + release/content/release.json
node scripts/cms.mjs release    # Strapi → content/ → kiểm tra → gửi lên máy chủ
```

## Quy tắc chung

- **Mã (id) không bao giờ đổi** sau khi phát hành: tiến độ, sao, lịch sử luyện của người học gắn theo mã bài học, mã bài
  hát và mã bài tập. Mã bài học: chữ thường, số, dấu chấm, gạch ngang (vd `solo.keys`, `acc.waltz`); mã bài hát: chữ
  thường, số, gạch ngang.
- Chữ luôn có tiếng Việt; thiếu tiếng Anh thì app hiện tiếng Việt (bộ kiểm tra cảnh báo).
- Bài học xong khi mọi hoạt động bắt buộc đạt ≥ 80 %. Mỗi mục tiêu ("Sau bài này bạn sẽ…") nên kiểm chứng được bằng
  một hoạt động.
- **Gói Pro**: bài học trong chương có `pro`; bài hát không ở mức Cơ bản hoặc có `pro`. Thân bài Pro (lý thuyết, mẹo,
  lời dặn, nốt nhạc) không bao giờ đóng vào app — chỉ máy chủ phát cho tài khoản có quyền. Tên, tóm tắt, mục tiêu, kỹ
  năng là công khai (hiện trong danh sách để người dùng biết sẽ học gì).
- Bài hát chỉ dùng giai điệu **phạm vi công cộng** hoặc đã có giấy phép; ghi rõ tác giả / năm ở "nguồn gốc".

## Hoạt động (`activities[].step`)

| Dạng | Ví dụ | Ghi chú |
|---|---|---|
| Mức bài tập | `read-treble`, `chord-major`, `finger-scale-c` | danh sách trong `web/src/learn/levels.ts` (`LEVELS`) |
| Bài hát | `song:twinkle` | Nghe → Chờ phím → 60 % → đúng tốc độ |
| Bản đệm | `song:twinkle~block` | người học chơi tay trái theo hợp âm; kiểu: `root`, `block`, `bass-chord`, `waltz`, `waltz-arp`, `broken`, `arp`, `alberti`, `pop`, `slowrock` (phải hợp nhịp của bài) |
| Tầng Tutor | `song:twinkle#3` | bài có hợp âm: 5 tầng; bài có sẵn tay trái: 3 tầng |

`mode: "challenge"` = thử thách 60 giây; `optional: true` = không bắt buộc để xong bài.

## Bài hát

```
rh / lh   C4q D4q E4h | F4q.@4 E4e D4h       ô nhịp ngăn bằng |, mỗi ô phải đủ phách (bộ kiểm tra báo ô thiếu / thừa)
          nốt: <A–G><# | b>?<quãng tám><w h q e s><.>?<@ngón>?     lặng: r<w h q e s><.>?
          hợp âm nhiều nốt: C3+E3+G3h@531
chords    C | F C | G7 | -                     mỗi ô một nhóm, chia đều phách; - = không có hợp âm
          C Cm C7 Cmaj7 Cm7 Cdim Caug Csus2 Csus4 C6, nốt trầm: F/C
lyrics    Twin- kle twin- kle | lit- tle star     theo ô như chords; mỗi âm tiết một nốt tay phải (bỏ qua dấu lặng)
          "-" cuối âm tiết = từ chưa hết; _ = nốt không có lời; ô ít âm tiết hơn nốt thì nốt cuối ô không lời
```

Lời: chỉ dùng **lời nguyên ngữ thuộc phạm vi công cộng** (tác giả mất trên 70 năm / bài dân gian). Bản dịch lời Việt
thường còn bản quyền — không đưa vào nếu chưa có giấy phép.

Không có `lh` mà có `chords` → app tự sinh phần đệm tay trái (Đệm hát, các tầng Tutor).

## Sơ đồ trong thẻ lý thuyết (`theory[].diagram`)

```jsonc
{ "kind": "keys", "from": 55, "to": 72,                       // dải phím (số MIDI, Đô giữa = 60)
  "marks": [ { "midi": 60, "name": true, "tone": "accent" },  // name: hiện tên nốt theo cài đặt người học
             { "midi": 62, "label": "2", "tone": "right" } ] } // label: chữ tuỳ ý (số ngón…)
{ "kind": "staff", "clef": "treble", "notes": [60, 62, 64] }  // khuông khoá Sol / Fa ("bass")
{ "kind": "chords", "symbols": ["C", "F/C", "G/B"] }           // mỗi hợp âm một bàn phím nhỏ
{ "kind": "count", "beats": ["1", "&", "2", "&"], "accents": [0, 2] }  // ô đếm phách
```

`tone`: `accent` (xanh) · `ok` (xanh lá) · `warn` (vàng) · `left` (cam, tay trái) · `right` (xanh, tay phải) · `muted`.
