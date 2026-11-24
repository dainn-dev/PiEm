// Trang chủ đề "học piano" cho tìm kiếm (người mới, đàn cơ qua micro, đàn MIDI, đệm hát). Nội dung dài viết song ngữ
// { vi, en } ngay tại đây như khoá học (learn/text.ts); chỉ nói tính năng đã có (README.md, PLAN.md, store listing).
import type { ReactNode } from 'react';
import { SEO_COURSES } from 'virtual:piem-seo';
import { t } from '../../i18n';
import { l, tx, type L } from '../../learn/text';
import { Link } from '../router';
import { PrimaryDownload } from '../parts';
import { SONGS_PATH, type LearnPath } from '../routes';
import { faqLd, useJsonLd } from '../seo';

interface Section {
  h2: L;
  body?: L[];
  list?: L[];
  /** Danh sách chương của một khoá (lấy từ mục lục nội dung). */
  course?: 'solo' | 'accomp';
}

interface Topic {
  eyebrow: L;
  h1: L;
  lead: L;
  sections: Section[];
  faq: { q: L; a: L }[];
}

/** Tên ngắn của từng trang — dùng cho link "Đọc thêm" và chân trang. */
export const LEARN_LINKS: { to: LearnPath; label: L }[] = [
  { to: '/hoc-piano-cho-nguoi-moi', label: l('Học piano cho người mới', 'Piano for beginners') },
  { to: '/hoc-piano-dan-co', label: l('Học với đàn cơ (micro)', 'Learning on an acoustic piano') },
  { to: '/hoc-piano-voi-dan-midi', label: l('Học với đàn MIDI / đàn điện', 'Learning with a MIDI keyboard') },
  { to: '/hoc-dem-hat-piano', label: l('Học đệm hát piano', 'Piano accompaniment') },
];

const TOPICS: Record<LearnPath, Topic> = {
  '/hoc-piano-cho-nguoi-moi': {
    eyebrow: l('Người mới bắt đầu', 'Beginners'),
    h1: l('Học piano cho người mới bắt đầu, mỗi ngày 10 phút', 'Learn piano from scratch, 10 minutes a day'),
    lead: l(
      'Không cần biết nhạc lý, không cần đọc bản nhạc trước. PiEm dẫn bạn từ phím Đô đầu tiên tới những bản cổ điển ngắn, có chấm điểm sau mỗi lượt đàn.',
      'No music theory or sheet-music reading needed up front. PiEm takes you from your first C to short classical pieces, scoring every attempt.',
    ),
    sections: [
      {
        h2: l('Bắt đầu từ đâu?', 'Where to start?'),
        body: [
          l(
            'Tải app PiEm (Windows, macOS hoặc Android), mở Học và chọn khoá Solo. Chương đầu chỉ có bàn phím và năm ngón tay: tìm Đô giữa, gọi tên các phím trắng, đặt tay phải rồi tay trái vào thế.',
            'Install PiEm (Windows, macOS or Android), open Learn and pick the Solo course. The first chapter is just the keyboard and five fingers: find middle C, name the white keys, then place the right and left hand.',
          ),
          l(
            'Chưa có đàn vẫn bắt đầu được: chạm phím trên màn hình hoặc dùng bàn phím máy tính. Có đàn thì nối đàn điện qua USB hoặc để app nghe đàn cơ qua micro.',
            'No piano yet? Tap the on-screen keys or use the computer keyboard. With an instrument, connect a digital piano over USB or let the app listen to an acoustic piano through the microphone.',
          ),
        ],
      },
      {
        h2: l('Hai khoá học', 'Two courses'),
        body: [
          l(
            'Solo dạy chơi giai điệu và đọc nốt: thế tay, tiết tấu, khuông nhạc, phím đen, gam, hợp âm, rồi Minuet, Für Elise, Prelude Đô trưởng. Đệm hát dạy hợp âm tay trái để vừa đàn vừa hát.',
            'Solo teaches melodies and reading: hand positions, rhythm, the staff, black keys, scales and chords, ending with a Minuet, Für Elise and the C major Prelude. Accompaniment teaches left-hand chords so you can play while singing.',
          ),
        ],
        course: 'solo',
      },
      {
        h2: l('Một buổi học trông thế nào', 'What a session looks like'),
        list: [
          l('Mỗi bài 5–15 phút: lý thuyết ngắn có sơ đồ phím, rồi các hoạt động luyện có chấm điểm.', 'Each lesson takes 5–15 minutes: short theory with keyboard diagrams, then scored practice.'),
          l('Đạt 80 % là qua bài; 90 % và 97 % để lấy thêm sao. Không phải học thuộc lòng.', 'Reach 80% to pass; 90% and 97% earn extra stars. No memorising required.'),
          l('Tab Hôm nay tự lập buổi tập khoảng 10 phút: khởi động, bài mới, ôn tập và thử thách.', 'The Today tab builds a ~10-minute session: warm-up, a new lesson, review and a challenge.'),
          l('Chuỗi ngày, mục tiêu phút tập và danh sách kỹ năng đã có giúp bạn thấy mình tiến bộ.', 'Streaks, a daily-minutes goal and a list of skills you have unlocked show your progress.'),
        ],
      },
      {
        h2: l('Bài hát đầu tiên', 'Your first songs'),
        body: [
          l(
            'Ngay trong chương 2 bạn đã chơi Bánh nóng (Hot Cross Buns), Chú cừu của Mary, Khúc hoan ca. Thư viện có thêm các bài Cơ bản miễn phí như Ngôi sao lấp lánh, Kìa con bướm vàng; Tutor chia mỗi bài thành từng tầng từ giai điệu tới bản hai tay.',
            'By chapter 2 you are already playing Hot Cross Buns, Mary Had a Little Lamb and Ode to Joy. The library adds free Basic songs such as Twinkle, Twinkle and Frère Jacques; the Tutor splits each song into layers from melody to both hands.',
          ),
        ],
      },
    ],
    faq: [
      {
        q: l('Người lớn tự học piano tại nhà được không?', 'Can an adult teach themselves piano at home?'),
        a: l(
          'Được. Khoá Solo bắt đầu từ việc tìm phím Đô và đặt tay, mỗi bài có lý thuyết ngắn và bài luyện chấm điểm, nên bạn biết mình đàn đúng hay sai mà không cần người kèm. App không thay được giáo viên ở các kỹ thuật nâng cao, nhưng đủ để đi từ con số 0 tới các bản cổ điển ngắn.',
          'Yes. The Solo course starts with finding C and placing your hands, and every lesson has short theory plus scored exercises, so you know whether you played it right without a teacher. The app does not replace a teacher for advanced technique, but it takes you from zero to short classical pieces.',
        ),
      },
      {
        q: l('Học mỗi ngày bao lâu là đủ?', 'How long should I practise each day?'),
        a: l(
          'Khoảng 10 phút đều đặn mỗi ngày. Tab Hôm nay tự lập buổi tập cỡ đó, trộn bài mới với ôn tập; bạn có thể đặt mục tiêu phút tập của riêng mình.',
          'About 10 minutes every day. The Today tab builds a session of that length, mixing new material with review; you can set your own daily-minutes goal.',
        ),
      },
      {
        q: l('Học thử có mất phí không?', 'Is there a free part?'),
        a: l(
          'Bốn chương đầu khoá Solo, chương 1 khoá Đệm hát và các bài hát Cơ bản là miễn phí. Các chương sau và bài hát Sơ cấp / Trung cấp thuộc gói PiEm Pro; mỗi tài khoản được dùng thử Pro 14 ngày, không cần thẻ.',
          'The first four chapters of Solo, chapter 1 of Accompaniment and all Basic songs are free. Later chapters and Elementary / Intermediate songs need PiEm Pro; every account can try Pro free for 14 days, no card required.',
        ),
      },
      {
        q: l('Không có đàn thì học được không?', 'Can I learn without a piano?'),
        a: l(
          'Được để bắt đầu: chạm phím trên màn hình hoặc dùng bàn phím máy tính. Muốn tiến xa thì nên có đàn — đàn điện cắm USB hoặc đàn cơ dùng micro đều được.',
          'Enough to get started: tap the on-screen keys or use the computer keyboard. To go further you will want an instrument — a USB digital piano or an acoustic piano via the microphone both work.',
        ),
      },
    ],
  },

  '/hoc-piano-dan-co': {
    eyebrow: l('Đàn cơ · micro', 'Acoustic piano · microphone'),
    h1: l('Học piano với đàn cơ: app nghe tiếng đàn qua micro', 'Learn on an acoustic piano: the app listens through the microphone'),
    lead: l(
      'Đàn cơ (upright, grand) hay đàn điện không có cổng USB vẫn luyện được với PiEm: micro của máy tính hoặc điện thoại nhận từng nốt, chấm điểm và chờ bạn bấm đúng như khi cắm đàn MIDI.',
      'An acoustic piano (upright or grand), or a digital piano without USB, still works with PiEm: the computer or phone microphone picks up each note, scores it and waits for the right key just like a MIDI keyboard.',
    ),
    sections: [
      {
        h2: l('Cách bật', 'How to turn it on'),
        list: [
          l('Mở Cài đặt → Nghe qua micro → bật, chọn micro.', 'Open Settings → Listen via microphone → turn it on and choose a microphone.'),
          l('Đàn thử vài nốt, xem đồng hồ mức âm nhảy theo; chỉnh độ nhạy Thấp / Vừa / Cao nếu cần.', 'Play a few notes and watch the level meter; adjust the sensitivity (Low / Medium / High) if needed.'),
          l('App tự đo độ lệch chuẩn của đàn (A4 = …). Đàn lâu chưa lên dây cũng không sao; bấm Đo lại sau khi chỉnh dây.', 'The app measures how your piano is tuned (A4 = …). An out-of-tune piano is fine; press Re-measure after it is tuned.'),
          l('Vào bài học hoặc bài hát, chọn Chờ phím hoặc Luyện tập và đàn như bình thường.', 'Open a lesson or song, choose Wait or Practice and play as usual.'),
        ],
      },
      {
        h2: l('Để app nghe chính xác', 'Getting accurate detection'),
        list: [
          l('Đặt máy gần đàn, phòng yên tĩnh — tiếng TV, quạt, người nói chuyện làm nhiễu.', 'Put the device close to the piano in a quiet room — TV, fans and conversation all add noise.'),
          l('Nên đeo tai nghe để tiếng app (tay còn lại, máy gõ nhịp) không lọt vào micro.', 'Wear headphones so the app’s own sound (the other hand, the metronome) does not leak into the microphone.'),
          l('Tai nghe Bluetooth có độ trễ; chỉnh bù độ trễ tiếng / hình trong Cài đặt → Âm thanh.', 'Bluetooth headphones add latency; compensate in Settings → Sound.'),
          l('Chính xác nhất ở Chờ phím và Luyện tập, vì app biết trước nốt cần nghe.', 'Detection is most accurate in Wait and Practice, because the app knows which notes to expect.'),
        ],
      },
      {
        h2: l('Giới hạn nên biết', 'Known limitations'),
        list: [
          l('Nốt rất trầm (A0–C1, đầu trái bàn phím) còn nhận kém.', 'Very low notes (A0–C1, the far left of the keyboard) are still detected poorly.'),
          l('Nốt lặp rất nhanh trên cùng một phím có thể bị gộp làm một.', 'Very fast repeats of the same key may be merged into one note.'),
          l('Chơi tự do không theo bài (ví dụ thu nhạc trong Sáng tác) bắt hợp âm kém hơn — micro hợp nhất với giai điệu.', 'Free playing without a score (e.g. recording in Compose) catches chords less reliably — the microphone suits melodies best.'),
          l('Đàn điện có cổng USB vẫn nên cắm dây: chính xác hơn và trễ thấp hơn micro.', 'If your digital piano has USB, use the cable: it is more accurate and has lower latency than the microphone.'),
        ],
      },
      {
        h2: l('Quyền riêng tư', 'Privacy'),
        body: [
          l(
            'Micro chỉ bật khi bạn bật Nghe qua micro. Âm thanh được phân tích ngay trên máy, không gửi lên máy chủ.',
            'The microphone is only used while Listen via microphone is on. Audio is analysed on your device and never uploaded.',
          ),
        ],
      },
    ],
    faq: [
      {
        q: l('Đàn cơ có dùng được với app học piano không?', 'Does an acoustic piano work with a piano-learning app?'),
        a: l(
          'Có. PiEm nghe đàn qua micro trên Windows, macOS và Android, đi chung đường chấm điểm và chế độ Chờ phím với đàn MIDI. Không cần mua thêm thiết bị.',
          'Yes. PiEm listens through the microphone on Windows, macOS and Android, using the same scoring and Wait mode as a MIDI keyboard. No extra hardware needed.',
        ),
      },
      {
        q: l('Vì sao app không nhận một số nốt?', 'Why are some notes not detected?'),
        a: l(
          'Thường do tiếng ồn, máy đặt xa đàn hoặc tiếng app lọt vào micro. Hãy đặt máy gần đàn, đeo tai nghe và thử độ nhạy khác. Nốt rất trầm (A0–C1) và nốt lặp rất nhanh là giới hạn hiện tại của cách nghe qua micro.',
          'Usually noise, the device being far from the piano, or the app’s sound leaking into the mic. Move closer, wear headphones and try another sensitivity. Very low notes (A0–C1) and very fast repeats are current limits of microphone detection.',
        ),
      },
      {
        q: l('Đàn chưa lên dây chuẩn có sao không?', 'Does my piano need to be perfectly in tune?'),
        a: l(
          'Không. App tự đo độ lệch chuẩn của đàn (A4) và nghe theo đó; bấm Đo lại nếu vừa lên dây.',
          'No. The app measures your piano’s tuning (A4) and listens accordingly; press Re-measure after tuning.',
        ),
      },
      {
        q: l('Tiếng đàn có bị ghi âm gửi đi không?', 'Is my playing recorded and uploaded?'),
        a: l('Không. Âm thanh chỉ được phân tích trên máy của bạn để nhận nốt.', 'No. Audio is only analysed on your device to detect notes.'),
      },
    ],
  },

  '/hoc-piano-voi-dan-midi': {
    eyebrow: l('Đàn điện · MIDI USB', 'Digital piano · USB MIDI'),
    h1: l('Học piano với đàn điện / keyboard MIDI cắm USB', 'Learn piano with a USB MIDI keyboard or digital piano'),
    lead: l(
      'Cắm đàn điện hoặc keyboard MIDI vào máy tính bằng cáp USB: PiEm nhận chính xác từng nốt bạn bấm, chấm điểm ngay và có chế độ Chờ phím — bấm đúng mới đi tiếp.',
      'Plug a digital piano or MIDI keyboard into your computer with a USB cable: PiEm reads every key you press, scores it instantly and offers Wait mode — the song only moves on when you hit the right note.',
    ),
    sections: [
      {
        h2: l('Cần gì', 'What you need'),
        list: [
          l('Máy tính Windows 10 / 11 hoặc macOS cài app PiEm.', 'A Windows 10 / 11 or macOS computer with PiEm installed.'),
          l('Đàn điện / keyboard có cổng USB (thường ghi USB to Host hoặc USB Computer) và cáp USB phù hợp. Đàn chuẩn USB MIDI thường không cần cài driver.', 'A digital piano / keyboard with a USB port (often labelled USB to Host or USB Computer) and a matching cable. Class-compliant USB MIDI keyboards usually need no driver.'),
          l('Bản Android hiện chưa nhận đàn MIDI USB — trên điện thoại hãy dùng micro hoặc chạm màn hình.', 'The Android app does not support USB MIDI yet — on a phone, use the microphone or touch.'),
        ],
      },
      {
        h2: l('Kết nối', 'Connecting'),
        list: [
          l('Cắm đàn, mở PiEm, bấm nút trạng thái đàn trên thanh luyện tập (hoặc Cài đặt → Đàn MIDI) và chọn thiết bị.', 'Plug in the keyboard, open PiEm, click the keyboard status button on the practice bar (or Settings → MIDI keyboard) and pick the device.'),
          l('Chọn chế độ Luyện tập hoặc Chờ phím (phím tắt M) và tay muốn luyện.', 'Choose Practice or Wait mode (shortcut M) and the hand you want to practise.'),
          l('Phím bạn bấm sáng màu xanh lá trên đàn 3D; tay phải xanh dương, tay trái màu cam.', 'Keys you press light up green on the 3D piano; the right hand is blue, the left hand orange.'),
        ],
      },
      {
        h2: l('Làm được gì với đàn MIDI', 'What a MIDI keyboard unlocks'),
        list: [
          l('Toàn bộ bài học, bài hát và Tutor đều chấm điểm theo nốt và thời điểm bạn bấm.', 'Every lesson, song and Tutor layer is scored on the notes you play and their timing.'),
          l('Chậm lại, lặp đoạn khó (A–B), tập từng tay, bật máy gõ nhịp theo bài.', 'Slow down, loop hard passages (A–B), practise one hand at a time, use the song-synced metronome.'),
          l('Sáng tác: thu bằng đàn MIDI, sửa nốt trên khuông, xuất MIDI, MusicXML, PDF, WAV.', 'Compose: record from the keyboard, edit notes on the staff, export MIDI, MusicXML, PDF and WAV.'),
          l('Mở file MIDI / MusicXML của bạn để luyện theo.', 'Open your own MIDI / MusicXML files and practise along.'),
        ],
      },
    ],
    faq: [
      {
        q: l('Đàn của tôi có dùng được không?', 'Will my keyboard work?'),
        a: l(
          'Nếu đàn có cổng USB gửi MIDI (USB to Host / USB Computer) thì gần như chắc chắn được trên Windows và macOS. Đàn chỉ có cổng MIDI 5 chân cần thêm cáp chuyển MIDI → USB. Đàn không có cổng nào thì dùng micro.',
          'If it has a USB port that sends MIDI (USB to Host / USB Computer), it almost certainly works on Windows and macOS. Keyboards with only 5-pin MIDI need a MIDI-to-USB interface. With no port at all, use the microphone.',
        ),
      },
      {
        q: l('Có dùng đàn MIDI trên điện thoại Android được không?', 'Can I use a MIDI keyboard on Android?'),
        a: l(
          'Chưa. Bản Android hiện nhận nốt qua micro hoặc chạm màn hình; đàn MIDI USB chỉ có trên bản Windows và macOS.',
          'Not yet. The Android app takes input from the microphone or touch; USB MIDI is available on Windows and macOS.',
        ),
      },
      {
        q: l('Đàn MIDI hay micro tốt hơn?', 'MIDI or microphone — which is better?'),
        a: l(
          'Cắm dây MIDI chính xác hơn và trễ thấp hơn, nhận được cả hợp âm và nốt rất trầm. Micro tiện cho đàn cơ hoặc khi không có cáp.',
          'A MIDI cable is more accurate with lower latency, and handles chords and very low notes. The microphone is handy for acoustic pianos or when you have no cable.',
        ),
      },
      {
        q: l('Máy báo không thấy đàn thì làm sao?', 'The app does not see my keyboard — what now?'),
        a: l(
          'Kiểm tra cáp có truyền dữ liệu (không phải cáp chỉ sạc), cắm cổng USB khác, bật đàn trước khi mở thiết bị trong Cài đặt → Đàn MIDI, và đóng phần mềm khác đang giữ đàn.',
          'Check the cable carries data (not a charge-only cable), try another USB port, turn the keyboard on before choosing it in Settings → MIDI keyboard, and close other software holding the device.',
        ),
      },
    ],
  },

  '/hoc-dem-hat-piano': {
    eyebrow: l('Đệm hát', 'Accompaniment'),
    h1: l('Học đệm hát piano: hợp âm tay trái và các điệu đệm', 'Learn piano accompaniment: left-hand chords and patterns'),
    lead: l(
      'Khoá Đệm hát dạy bạn giữ nhịp bằng tay trái theo hợp âm trong khi app phát giai điệu như người hát — từ ba hợp âm C – F – G tới Valse, Pop và Slow rock.',
      'The Accompaniment course teaches you to keep time with left-hand chords while the app plays the melody like a singer — from the three chords C – F – G to waltz, pop and slow-rock patterns.',
    ),
    sections: [
      {
        h2: l('Học như thế nào', 'How it works'),
        list: [
          l('Bạn chơi tay trái theo ký hiệu hợp âm; app phát giai điệu để bạn nghe như có người hát cùng.', 'You play the left hand from chord symbols; the app plays the melody so it sounds like someone singing along.'),
          l('Chấm theo tên nốt: thế đảo hay quãng tám khác bản mẫu vẫn được tính đúng.', 'Scoring follows note names: inversions or a different octave from the model still count.'),
          l('Chờ phím cho tay trái: mỗi hợp âm chỉ cần bấm đủ các nốt một lần là đi tiếp.', 'Wait mode for the left hand: press each chord’s notes once to move on.'),
        ],
        course: 'accomp',
      },
      {
        h2: l('Đệm cho bài hát trong thư viện', 'Accompany songs from the library'),
        body: [
          l(
            'Bài có hợp âm trong thư viện có mục Đệm hát với các kiểu đệm hợp nhịp của bài: nốt trầm, hợp âm khối, trầm – hợp âm, Valse, rải 1-5-8, Alberti, Pop, Slow rock… App tự soạn phần tay trái từ hợp âm, chọn thế bấm gần nhau để tay ít phải nhảy.',
            'Library songs with chords include an Accompaniment section with patterns that fit the song’s meter: bass notes, block chords, bass–chord, waltz, broken 1-5-8, Alberti, pop, slow rock… The app writes the left hand from the chords, choosing nearby voicings so your hand barely moves.',
          ),
          l(
            'Tutor của mỗi bài cũng đi qua các tầng giai điệu → nốt trầm → hợp âm khối → điệu đệm → bản hoàn chỉnh.',
            'Each song’s Tutor also walks through melody → bass → block chords → pattern → full version.',
          ),
        ],
      },
    ],
    faq: [
      {
        q: l('Chưa biết hợp âm có học đệm hát được không?', 'Can I learn accompaniment without knowing chords?'),
        a: l(
          'Được. Chương 1 bắt đầu từ hợp âm ba trưởng là gì, ba hợp âm chính C – F – G và đệm bằng nốt trầm, có sơ đồ phím cho từng hợp âm. Chương này miễn phí.',
          'Yes. Chapter 1 starts with what a major triad is, the three primary chords C – F – G and bass-note accompaniment, with a keyboard diagram for every chord. This chapter is free.',
        ),
      },
      {
        q: l('Nên học Solo hay Đệm hát trước?', 'Solo or Accompaniment first?'),
        a: l(
          'Nếu chưa từng chơi đàn, nên học vài chương đầu khoá Solo để quen bàn phím và số ngón. Muốn đệm cho người khác hát sớm thì có thể học song song hai khoá; buổi tập hằng ngày đi theo khoá bạn mở gần nhất.',
          'If you have never played, do the first few Solo chapters to learn the keyboard and finger numbers. If you want to accompany singing early, take both courses in parallel; the daily session follows the course you opened most recently.',
        ),
      },
      {
        q: l('Có đệm được bài hát tiếng Việt không?', 'Can I accompany Vietnamese songs?'),
        a: l(
          'Thư viện hiện chỉ có giai điệu thuộc phạm vi công cộng (dân ca, thiếu nhi, cổ điển, bài lễ hội). Các điệu đệm và vòng hợp âm học trong khoá dùng được cho bất kỳ bài nào có hợp âm, kể cả bài Việt bạn tự tra hợp âm.',
          'The library only contains public-domain melodies (folk, children’s, classical and holiday songs). The patterns and chord progressions from the course work for any song with chords, including Vietnamese songs you look up yourself.',
        ),
      },
      {
        q: l('Khoá Đệm hát có miễn phí không?', 'Is the Accompaniment course free?'),
        a: l(
          'Chương 1 miễn phí. Các chương sau (thế đảo, điệu đệm 4/4, hợp âm thứ, Valse, đệm nâng cao) thuộc gói PiEm Pro, có dùng thử 14 ngày.',
          'Chapter 1 is free. Later chapters (inversions, 4/4 patterns, minor chords, waltz, advanced accompaniment) need PiEm Pro, with a 14-day free trial.',
        ),
      },
    ],
  },
};

function CourseOutline({ id }: { id: 'solo' | 'accomp' }) {
  const c = SEO_COURSES.find((x) => x.id === id);
  if (!c) return null;
  const lessons = c.units.reduce((n, u) => n + u.lessons, 0);
  return (
    <>
      <p>
        <b>{tx(c.title)}</b> — {tx(c.tagline)}. {t('{units} chương, {lessons} bài học.', { units: c.units.length, lessons })}
      </p>
      <ol className="lp-outline">
        {c.units.map((u, i) => (
          <li key={i}>
            <b>{tx(u.title)}</b> {u.pro ? <span className="lp-tag">Pro</span> : <span className="lp-tag free">{t('Miễn phí')}</span>}
            <br />
            <span className="lp-muted">{tx(u.goal)}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

export function LearnPage({ path }: { path: LearnPath }) {
  const topic = TOPICS[path];
  const faq = topic.faq.map((f) => ({ q: tx(f.q), a: tx(f.a) }));
  useJsonLd(faqLd(faq));

  const para = (x: L, i: number): ReactNode => <p key={i}>{tx(x)}</p>;

  return (
    <>
      <section className="lp-page-head">
        <div className="lp-wrap lp-narrow">
          <p className="lp-eyebrow">{tx(topic.eyebrow)}</p>
          <h1 className="lp-h1 lp-h1-sm">{tx(topic.h1)}</h1>
          <p className="lp-lead">{tx(topic.lead)}</p>
          <div className="lp-actions">
            <PrimaryDownload />
          </div>
        </div>
      </section>

      <section className="lp-section lp-section-tight">
        <div className="lp-wrap lp-narrow lp-prose">
          {topic.sections.map((s, i) => (
            <div key={i}>
              <h2>{tx(s.h2)}</h2>
              {s.body?.map(para)}
              {s.list && (
                <ul>
                  {s.list.map((x, j) => (
                    <li key={j}>{tx(x)}</li>
                  ))}
                </ul>
              )}
              {s.course && <CourseOutline id={s.course} />}
            </div>
          ))}

          <h2>{t('Câu hỏi thường gặp')}</h2>
          <div className="lp-faq">
            {faq.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>

          <h2>{t('Đọc thêm')}</h2>
          <ul>
            {LEARN_LINKS.filter((x) => x.to !== path).map((x) => (
              <li key={x.to}>
                <Link to={x.to} className="lp-link">
                  {tx(x.label)}
                </Link>
              </li>
            ))}
            <li>
              <Link to={SONGS_PATH} className="lp-link">
                {t('Cách đánh piano những bài quen thuộc')}
              </Link>
            </li>
            <li>
              <Link to="/pricing" className="lp-link">
                {t('Bảng giá')}
              </Link>
            </li>
          </ul>
        </div>
      </section>

      <section className="lp-section">
        <div className="lp-wrap">
          <div className="lp-cta-band">
            <div>
              <h2 className="lp-h2">{t('Tập ngay trong app PiEm')}</h2>
              <p className="lp-muted">{t('Miễn phí cho Windows, macOS và Android. Các bài Cơ bản và những chương đầu của khoá học không cần trả phí.')}</p>
            </div>
            <div className="lp-actions">
              <Link to="/download" className="lp-btn lp-btn-primary lp-btn-lg">
                {t('Tải app')}
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
