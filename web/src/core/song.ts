// Hợp đồng dữ liệu bản nhạc dùng chung giữa piano-core (Rust/WASM), Player và UI.
// Thời gian tính bằng giây theo tempo gốc của bản nhạc (đã áp tempo map của MIDI / tempo của MusicXML).
// Các trường đánh dấu "?" chỉ có khi nguồn cung cấp được (MusicXML), MIDI bỏ trống.

export type Hand = 'L' | 'R';

export interface SongNote {
  midi: number; // 21..108
  start: number; // giây
  end: number; // giây, > start
  velocity: number; // 0..1
  hand: Hand;
  track: number; // MIDI: chỉ số track; MusicXML: chỉ số part trong bản nhạc
  /** Số ngón in trên bản nhạc (1 = ngón cái). */
  finger?: 1 | 2 | 3 | 4 | 5;
  /** Chỉ số ô nhịp theo thứ tự PHÁT (song.measures[measure]). */
  measure?: number;
}

export interface PedalEvent {
  time: number; // giây
  down: boolean; // sustain (CC64 >= 64)
}

export interface SongTrack {
  index: number;
  name: string;
  noteCount: number;
  hand: Hand | 'both'; // 'both' = track chứa cả 2 tay, tay được gán theo từng note
}

/** Một ô nhịp theo thứ tự phát (đã mở các dấu lặp lại, nên một ô trong bản nhạc có thể xuất hiện nhiều lần). */
export interface SongMeasure {
  index: number; // thứ tự phát, 0..
  scoreIndex: number; // chỉ số ô nhịp trong bản nhạc (0-based, theo thứ tự xuất hiện trong part)
  number: string; // nhãn ô nhịp in trên bản nhạc (thuộc tính number của <measure>)
  start: number; // giây
  end: number; // giây
  beats: number; // nhịp: tử số (vd 3 trong 3/4)
  beatType: number; // nhịp: mẫu số (vd 4 trong 3/4)
}

export type SongWarningKind =
  | 'measure-count'
  | 'measure-duration'
  | 'no-piano-part'
  | 'octave-shift'
  | 'hand-crossing'
  | 'measure-width'
  | 'hand-span'
  | 'other';

/** Dấu hiệu bản nhạc (thường do OMR) có lỗi, để màn hình kiểm tra hiển thị. */
export interface SongWarning {
  kind: SongWarningKind;
  message: string; // tiếng Việt
  scoreIndex?: number; // ô nhịp liên quan
  part?: string; // tên part liên quan
}

export interface Song {
  name: string;
  duration: number; // giây, = end lớn nhất
  notes: SongNote[]; // sắp xếp theo start tăng dần, rồi theo midi
  pedal: PedalEvent[]; // sắp xếp theo time
  tracks: SongTrack[]; // chỉ các track/part có note
  range: [number, number]; // midi thấp nhất, cao nhất
  source?: 'midi' | 'musicxml';
  measures?: SongMeasure[];
  warnings?: SongWarning[];
}
