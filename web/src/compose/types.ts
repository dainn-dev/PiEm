// Hợp đồng dữ liệu của chế độ Sáng tác (xem PLAN.md → "Kế hoạch: chế độ Sáng tác cho nhạc sĩ").
// Bài sáng tác lưu theo TICK (PPQ = 480 / phách đen), không theo giây; chỉ đổi sang Song khi phát.
// JSON của kiểu này là định dạng tệp `.piem` và là thứ Rust (`piano-core::compose`, serde camelCase) đọc / ghi
// — đổi trường nào phải đổi cả hai phía và tăng `version`.

export const PPQ = 480;
export const COMPOSITION_VERSION = 1;

export interface MeterChange {
  /** Luôn ở đầu ô nhịp. Phần tử đầu tiên có tick = 0. */
  tick: number;
  beats: number;
  beatType: number;
}

export interface TempoChange {
  tick: number;
  /** BPM theo phách đen. Phần tử đầu tiên có tick = 0. */
  bpm: number;
}

export interface KeyChange {
  tick: number;
  /** Số dấu thăng (+) / giáng (−), −7..7. */
  fifths: number;
  mode: 'major' | 'minor';
}

export type Syllabic = 'single' | 'begin' | 'middle' | 'end';

export interface Lyric {
  text: string;
  syllabic: Syllabic;
  /** Gạch kéo dài (melisma) sau âm tiết. */
  extend?: boolean;
}

export interface CNote {
  /** Ổn định suốt đời nốt (hoàn tác, chọn, gộp đồng bộ). */
  id: string;
  tick: number;
  /** Độ dài tính bằng tick, > 0. */
  dur: number;
  /** Cao độ thật (âm thanh nghe được), 0..127. Trống: bảng trống General MIDI. */
  midi: number;
  /** 1..127 */
  vel: number;
  /** Piano: 1 = khuông trên (tay phải), 2 = khuông dưới (tay trái). Bè 1 khuông: luôn 1. */
  staff: 1 | 2;
  voice?: 1 | 2 | 3 | 4;
  finger?: 1 | 2 | 3 | 4 | 5;
  /** Ép cách viết dấu hoá (−2..2) khi khác mặc định theo hoá biểu. */
  spell?: -2 | -1 | 0 | 1 | 2;
  /** lyrics[0] = lời 1, lyrics[1] = lời 2… (phần tử null = không có lời ở dòng đó). */
  lyrics?: (Lyric | null)[];
}

export interface PedalMark {
  tick: number;
  down: boolean;
}

export type DynamicMark = 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff' | 'cresc' | 'dim';

export interface DynamicChange {
  tick: number;
  mark: DynamicMark;
  staff: 1 | 2;
}

export type Clef = 'treble' | 'bass' | 'treble8vb' | 'percussion';

/** Khoá thư viện âm thanh. 'piano' dùng sampler Salamander sẵn có. */
export type InstrumentId =
  | 'piano'
  | 'voice'
  | 'choir'
  | 'strings'
  | 'violin'
  | 'cello'
  | 'flute'
  | 'clarinet'
  | 'trumpet'
  | 'guitar'
  | 'bass'
  | 'drums';

export interface Part {
  id: string;
  name: string;
  instrument: InstrumentId;
  /** General MIDI program 0..127 khi xuất MIDI / phát ra đàn (trống: bỏ qua, dùng kênh 10). */
  program?: number;
  staves: 1 | 2;
  /** Khoá của khuông 1 (piano 2 khuông: luôn treble + bass). */
  clef?: Clef;
  /** Nhạc cụ dịch giọng: khuông ghi cao hơn tiếng thật bao nhiêu nửa cung (kèn Si giáng = 2). */
  transpose?: number;
  /** 0..1 */
  volume: number;
  /** −1 (trái) .. 1 (phải) */
  pan: number;
  muted: boolean;
  solo: boolean;
  /** Sắp theo tick rồi midi. */
  notes: CNote[];
  pedal?: PedalMark[];
  dynamics?: DynamicChange[];
}

export type MarkKind = 'section' | 'chord' | 'text';

export interface Mark {
  id: string;
  tick: number;
  text: string;
  kind: MarkKind;
}

export interface Composition {
  version: typeof COMPOSITION_VERSION;
  id: string;
  title: string;
  composer?: string;
  /** ms từ epoch */
  created: number;
  modified: number;
  ppq: typeof PPQ;
  meters: MeterChange[];
  tempos: TempoChange[];
  keys: KeyChange[];
  /** parts[0] thường là piano (bè luyện tập / phím 3D). */
  parts: Part[];
  marks: Mark[];
  /**
   * Dấu lặp / khung volta / chỉ dẫn nhảy theo ô nhịp (thiếu = bài không có dấu lặp, phát đúng thứ tự viết).
   * Nốt luôn lưu theo THỨ TỰ VIẾT (tick viết); chỉ khi phát / xuất MIDI mới trải ra theo `bars`.
   * Sắp theo tick; mỗi tick tối đa một phần tử.
   */
  bars?: BarMarks[];
}

/**
 * Dấu của MỘT ô nhịp (cùng ngữ nghĩa với `Marks` trong crates/piano-core/src/musicxml/repeats.rs, chỉ có một
 * segno và một coda nên không cần nhãn). Ô = đoạn [tick, tick + độ dài ô theo nhịp đang hiệu lực).
 */
export interface BarMarks {
  id: string;
  /** Tick ĐẦU ô nhịp mang dấu (luôn nằm trên vạch nhịp). */
  tick: number;
  /** `|:` ở đầu ô. */
  repeatStart?: boolean;
  /** `:|` ở cuối ô; giá trị = tổng số lượt phát đoạn lặp (≥ 2; 2 = lặp một lần). */
  repeatEnd?: number;
  /** Khung volta BẮT ĐẦU ở ô này, các lượt được chơi khung, vd [1] hoặc [1, 2]. */
  ending?: number[];
  /** Khung volta KẾT THÚC ở cuối ô này (khung cũng tự kết thúc ở `:|` hoặc trước khung kế tiếp). */
  endingStop?: boolean;
  /** Mốc 𝄋 (segno) ở đầu ô. */
  segno?: boolean;
  /** Mốc 𝄌 (coda) ở đầu ô — đích của "To Coda". */
  coda?: boolean;
  /** Ở cuối ô: D.C. (về đầu bài) hoặc D.S. (về segno). Dừng ở Fine / nhảy To Coda tuỳ các dấu khác. */
  jump?: 'dc' | 'ds';
  /** "To Coda" ở cuối ô (chỉ có hiệu lực sau khi đã nhảy D.C. / D.S.). */
  toCoda?: boolean;
  /** "Fine" ở cuối ô (chỉ có hiệu lực sau khi đã nhảy D.C. / D.S.). */
  fine?: boolean;
}

/** Nốt của một bè đệm đã đổi sang giây (Player phát qua InstrumentRack). */
export interface AccompanimentNote {
  midi: number;
  start: number;
  end: number;
  /** 0..1 */
  velocity: number;
}

export interface AccompanimentPart {
  partId: string;
  instrument: InstrumentId;
  /** Kênh MIDI 0..15 khi phát ra đàn (trống = 9). */
  channel: number;
  program: number;
  notes: AccompanimentNote[];
}
