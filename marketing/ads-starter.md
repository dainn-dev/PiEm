# Quảng cáo trả phí — kế hoạch thử nghiệm

**Chỉ bắt đầu khi:**
- [ ] Umami đã chạy và ghi được: lượt vào landing theo `utm_*`, lượt bấm tải, đăng ký, bật dùng thử, mua (sự kiện đã gắn trong `web/src/analytics.ts`; cần bật Umami + build với `VITE_UMAMI_WEBSITE_ID`).
- [ ] Đã có ít nhất 3–4 tuần đăng tự nhiên để biết **video nào** giữ người xem tốt (dùng làm quảng cáo).
- [ ] Quyết định về pixel: Chính sách quyền riêng tư hiện cam kết "không quảng cáo, không bán dữ liệu, không đo lường mặc định" và đo lường nếu có thì tự vận hành, ẩn danh. **Không gắn Meta Pixel / TikTok Pixel** khi chưa cập nhật chính sách. Phương án mặc định: không pixel, đo bằng UTM + Umami + đơn hàng (tối ưu chiến dịch theo lượt nhấp / lượt xem trang đích, không theo chuyển đổi của nền tảng).

## 1. Nền tảng

| Nền tảng | Dùng cho | Ghi chú |
|---|---|---|
| **Meta (Facebook + Instagram Reels)** | Phụ huynh, người lớn tự học, chủ đàn cơ | Nhắm được theo tuổi, sở thích; Reels dùng lại video TikTok |
| **TikTok Ads** | Người lớn 18–34 tự học, đệm hát | Spark Ads đẩy video tự nhiên đang tốt nhất |
| YouTube / Google | Để sau | Tìm kiếm "học piano online", "app học piano" — làm khi có ngân sách lớn hơn |

**Điểm đến:** `https://piano.dainn.online/download` (người dùng muốn thử ngay) hoặc `/pricing` (chiến dịch ưu đãi). **Không** đưa thẳng tới file APK.
**Lọc thiết bị:** quảng cáo hiển thị trên điện thoại sẽ đưa người dùng iPhone tới trang không có app → **loại iOS** khỏi đối tượng (Meta / TikTok cho chọn hệ điều hành), hoặc dùng thông điệp "cho máy tính Windows / Mac" khi nhắm cả iOS.

## 2. Đối tượng

| # | Tên | Nhắm | Thông điệp |
|---|---|---|---|
| A1 | Người lớn tự học | 22–40, VN, sở thích: piano, nhạc cụ, học trực tuyến, tự học; Android hoặc máy tính | 10 phút / ngày, có chấm điểm |
| A2 | Phụ huynh | 28–45, sở thích: giáo dục trẻ em, nuôi dạy con, lớp năng khiếu; Android | Con tự tập ở nhà như chơi game |
| A3 | Đệm hát | 18–30, sở thích: hát, guitar, karaoke, organ, nhạc nhà thờ | Tay trái đệm hợp âm, app hát giai điệu |
| A4 | Rộng (để thuật toán tự tìm) | 18–45, VN, không sở thích | Video tự nhiên tốt nhất |
| (sau) | Retarget | Chỉ khi có pixel — hiện **không** dùng | — |

## 3. Ba góc quảng cáo + biến thể

Mỗi góc 2–3 video (lấy từ `video-scripts.md`) × 2 câu chữ.

### Góc 1 — "Bàn tay ảo: nhìn là biết bấm" (A1, A4)
Video: V01, V03, V28.
- **1a:** "Không biết ngón nào bấm phím nào? Bàn tay ảo 3D chỉ cho bạn. Học piano tiếng Việt, miễn phí 4 chương đầu."
- **1b:** "Học piano như chơi game: nốt rơi xuống đúng phím, sai thì app chờ bạn. Tải miễn phí cho Android, Windows, Mac."
- **1c (tiêu đề ngắn):** "Học piano 10 phút mỗi ngày, có chấm điểm."

### Góc 2 — "Đàn cơ nhà bạn cũng được chấm điểm" (A2, chủ đàn cơ)
Video: V02, V18, V25.
- **2a:** "Đàn mua cho con đang để làm cảnh? Bật micro, PiEm nghe từng nốt và chấm điểm — không cần đàn điện."
- **2b:** "Con tự tập đàn ở nhà, bố mẹ không cần biết nhạc. Khoá học tiếng Việt từng bước, chấm điểm qua micro."
- **2c:** "Đàn cơ, đàn điện, hay chưa có đàn — đều bắt đầu được. Miễn phí 4 chương đầu."

### Góc 3 — "Đệm hát bằng tay trái" (A3)
Video: V06, V23.
- **3a:** "Muốn vừa đàn vừa hát? Bắt đầu từ 3 hợp âm Đô – Fa – Sol. Chương 1 khoá Đệm hát miễn phí."
- **3b:** "Bạn chơi hợp âm tay trái, app phát giai điệu như người hát. Học đệm Pop, Valse, Slow rock bằng tiếng Việt."

**Không được viết:** "học xong trong 7 ngày", "hàng nghìn người dùng", "app số 1", "có mọi bài hát bạn thích", tên bài hát pop có bản quyền.

**Nút:** "Tải về" / "Tìm hiểu thêm". **UTM:** `utm_medium=paid&utm_campaign=ads-test-1&utm_content=<góc><biến thể>-<video>` vd `a2b-v02`.

## 4. Cấu trúc thử nghiệm (100–200k đ / ngày)

**Giai đoạn 1 — Tìm góc thắng (7 ngày, ~150k/ngày ≈ 1.050.000đ)**

| Chiến dịch | Nhóm quảng cáo | Ngân sách/ngày | Quảng cáo |
|---|---|---|---|
| Meta – Lượt xem trang đích | G1 × A1 | 50k | 1a, 1b × V01, V03 |
| | G2 × A2 | 50k | 2a, 2b × V02, V18 |
| TikTok – Lưu lượng truy cập | G1/G3 × A4 (rộng) | 50k | Spark Ads 3 video tự nhiên tốt nhất |

**Giai đoạn 2 — Dồn vào góc thắng (7–14 ngày, 150–200k/ngày)**
- Giữ 2 nhóm tốt nhất, thêm 2 video mới cùng góc.
- Thêm Góc 3 nếu A3 chưa thử, 50k/ngày.

**Giai đoạn 3 — Chiến dịch mùa** (Tết, 1/6, khai giảng — xem `seasonal-campaigns.md`): 200k/ngày trong 5–7 ngày ưu đãi, chỉ với video / góc đã thắng, đích `/pricing`.

Ngân sách mỗi tháng thử nghiệm: **3–6 triệu đồng**. Không tăng quá 30% / lần, mỗi lần cách nhau ≥ 2 ngày.

## 5. Quy tắc dừng / tăng

Đo theo Umami + đơn hàng (theo `utm_content`), xét sau ≥ 3 ngày **và** ≥ 100k tiêu cho mỗi quảng cáo.

| Chỉ số | Dừng nếu | Tăng nếu |
|---|---|---|
| Tỷ lệ xem 3 giây / hook (video) | < 25% | > 40% |
| CTR (liên kết) | < 0,8% | > 1,5% |
| Chi phí / lượt vào landing | > 3.000đ | < 1.500đ |
| Lượt vào landing → bấm tải | < 15% | > 30% |
| Chi phí / lượt bấm tải | > 15.000đ | < 7.000đ |
| Chi phí / đơn Pro (khi có đủ đơn) | > 1 tháng doanh thu của gói chủ yếu bán được | < 50% doanh thu đơn trung bình |

Các ngưỡng là **điểm khởi đầu** — sau 2 tuần thay bằng trung vị thực tế của chính bạn.

**Quy tắc thêm:**
- Quảng cáo tốt nhưng tần suất > 3 và CTR giảm 30% → thay video mới cùng góc (mỏi quảng cáo).
- Bình luận tiêu cực lặp lại (vd. "không có iPhone à?") → sửa câu chữ, ghim trả lời thật.
- Mỗi chủ nhật: tắt 1 quảng cáo kém nhất, thêm 1 video mới.
- Sau 4 tuần không có đơn Pro nào từ quảng cáo trong khi kênh tự nhiên vẫn ra đơn → **dừng quảng cáo**, dồn công sức vào nội dung và đối tác.

## 6. Bảng theo dõi tuần

| Tuần | Nền tảng | Góc / video | Tiêu (đ) | Hiển thị | Xem 3s % | CTR % | Vào landing | Bấm tải | Đăng ký | Dùng thử | Đơn Pro | Doanh thu | Quyết định |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | | | | | giữ / dừng / tăng |
