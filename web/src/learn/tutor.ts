// Tutor: hướng dẫn học trọn một bài từ cơ bản tới hoàn chỉnh theo tầng (arrange.ts tutorTiers). Mỗi tầng có mục tiêu,
// điều cần để ý, lỗi hay gặp; kiểu đệm của tầng có cách chơi riêng (PATTERNS[…].how).
import type { TierKind } from './arrange';
import { l, type L } from './text';

export interface TierGuide {
  goal: L;
  focus: L[];
  mistakes: L[];
}

export const TUTOR_METHOD: { title: L; body: L }[] = [
  {
    title: l('Từng tầng một', 'One layer at a time'),
    body: l(
      'Mỗi bài được tách thành nhiều tầng: giai điệu → nốt trầm → hợp âm khối → điệu đệm → bản hoàn chỉnh. Mỗi tầng chỉ thêm một thứ mới, nên bạn luôn chơi được.',
      'Each song is split into layers: melody → bass → block chords → accompaniment style → full version. Each layer adds just one new thing, so it always stays playable.',
    ),
  },
  {
    title: l('Bảy bước mỗi tầng', 'Seven steps per layer'),
    body: l(
      'Nghe mẫu → Chờ phím tay phải → tay trái → hai tay → chậm 60 % → vừa 80 % → đúng tốc độ. Đạt 80 % ở bước cuối là mở tầng sau.',
      'Listen → Wait (right hand) → left hand → both hands → slow 60 % → medium 80 % → full tempo. 80 % on the last step unlocks the next layer.',
    ),
  },
  {
    title: l('Chỗ khó thì lặp', 'Loop the hard parts'),
    body: l(
      'Gặp ô nhịp khó, dùng Lặp A–B trên thanh điều khiển để luyện riêng 1–2 ô, rồi quay lại cả bài.',
      'When a bar is hard, use A–B loop on the transport to drill just one or two bars, then return to the whole piece.',
    ),
  },
];

export const TIER_GUIDES: Record<TierKind, TierGuide> = {
  melody: {
    goal: l('Thuộc giai điệu bằng tay phải — phần người nghe nhớ nhất.', 'Learn the melody with the right hand — the part listeners remember.'),
    focus: [
      l('Đúng số ngón in trên bản nhạc ngay từ đầu', 'Use the printed fingering from the very start'),
      l('Hát nhẩm theo giai điệu khi chơi', 'Hum the tune as you play'),
      l('Giữ đủ trường độ nốt dài', 'Hold long notes for their full value'),
    ],
    mistakes: [l('Vội ở nốt trắng, nốt tròn', 'Rushing half and whole notes'), l('Đổi ngón tuỳ tiện ở chỗ đổi thế tay', 'Changing fingering at position shifts')],
  },
  bass: {
    goal: l('Thêm nốt gốc của hợp âm ở tay trái — bài có "nền".', 'Add chord roots in the left hand — the song gets a floor.'),
    focus: [
      l('Tay trái đổi nốt đúng lúc ký hiệu hợp âm đổi', 'Change the left-hand note exactly when the chord symbol changes'),
      l('Hai tay bấm cùng lúc ở phách 1', 'Both hands land together on beat 1'),
    ],
    mistakes: [l('Tay trái đợi tay phải rồi mới bấm', 'The left hand waits for the right'), l('Nhả nốt trầm quá sớm', 'Releasing the bass note too early')],
  },
  block: {
    goal: l('Nốt trầm thành hợp âm khối — đầy đặn hơn, dùng thế đảo gần.', 'The bass becomes a block chord — fuller, using close inversions.'),
    focus: [
      l('Ba ngón chạm phím cùng lúc, ngón 5 – 3 – 1 hoặc 5 – 2 – 1', 'All three fingers land together, 5 – 3 – 1 or 5 – 2 – 1'),
      l('Đổi hợp âm mà tay gần như đứng yên', 'Change chords while the hand barely moves'),
      l('Tay trái nhẹ hơn tay phải để giai điệu nổi', 'Keep the left hand softer so the melody stands out'),
    ],
    mistakes: [l('Hợp âm "rơi" từng nốt không cùng lúc', 'Chord notes landing one by one'), l('Nhảy cả bàn tay thay vì dùng thế đảo', 'Jumping the whole hand instead of using inversions')],
  },
  pattern: {
    goal: l('Hợp âm khối "chuyển động" theo điệu đệm của bài.', 'Block chords start moving in the song’s accompaniment style.'),
    focus: [
      l('Tay trái tự động: luyện riêng điệu đệm trước khi ghép', 'Make the left hand automatic: drill the pattern alone first'),
      l('Phách mạnh rõ, phách nhẹ nhẹ tay', 'Clear strong beats, light weak beats'),
    ],
    mistakes: [l('Điệu đệm chậm lại ở chỗ giai điệu khó', 'The pattern slows down where the melody is hard'), l('Quên đổi hợp âm giữa ô', 'Missing a mid-bar chord change')],
  },
  full: {
    goal: l('Bản hoàn chỉnh: điệu đệm giàu hơn, đúng tốc độ, có sắc thái.', 'The full version: a richer accompaniment, at tempo, with expression.'),
    focus: [
      l('Giai điệu hát, tay trái làm nền mềm', 'Let the melody sing over a soft left hand'),
      l('Chơi liền cả bài không dừng — sai thì đi tiếp', 'Play straight through without stopping — keep going after a slip'),
      l('Cuối câu nhạc hơi chậm và nhẹ lại', 'Ease off slightly at the end of phrases'),
    ],
    mistakes: [l('Tay trái to hơn giai điệu', 'Left hand louder than the melody'), l('Dừng lại sửa từng nốt sai', 'Stopping to fix every wrong note')],
  },
  left: {
    goal: l('Học riêng phần tay trái trong khi app chơi tay phải.', 'Learn the left-hand part while the app plays the right.'),
    focus: [l('Nghe tay phải của app để giữ nhịp', 'Listen to the app’s right hand to keep time'), l('Đúng ngón ở chỗ tay trái rải hợp âm', 'Correct fingering where the left hand arpeggiates')],
    mistakes: [l('Nhìn tay thay vì nhìn bản nhạc', 'Looking at your hands instead of the score')],
  },
  both: {
    goal: l('Ghép hai tay thành bản hoàn chỉnh.', 'Put both hands together into the full piece.'),
    focus: [l('Ghép thật chậm ở bước Chờ phím hai tay', 'Combine very slowly in two-hand Wait mode'), l('Chỗ chuyển tay phải liền như một tay', 'Hand-overs should sound like one hand')],
    mistakes: [l('Tăng tốc trước khi hai tay khớp', 'Speeding up before the hands are in sync')],
  },
};
