// Hợp đồng bộ chấm điểm luyện tập (logic trong piano-core, chạy qua WASM).
// Mọi thời gian là thời gian bài nhạc (giây, như player.time). Cửa sổ chấm tính theo thời gian thật,
// nên matcher cần biết tốc độ phát (setRate) để quy đổi.

import type { Hand } from './song';

export type Judgment = 'perfect' | 'good' | 'early' | 'late' | 'wrong' | 'miss';

export interface NoteResult {
  /** Chỉ số note trong song.notes; null với 'wrong' không khớp note nào. */
  noteIndex: number | null;
  midi: number;
  judgment: Judgment;
  /** Lệch thời gian thật (giây): dương = bấm muộn. 0 với 'miss' / 'wrong' / wait mode. */
  offset: number;
  /** Thời điểm (thời gian bài) xảy ra kết quả. */
  time: number;
}

export interface PracticeOptions {
  hands: Record<Hand, boolean>; // tay nào được chấm (tay kia app tự phát)
  wait: boolean; // wait mode: không chấm thời gian, chờ bấm đủ nhóm note
  rate: number;
  /** Tay trái khớp theo tên nốt, quãng tám bất kỳ (phần đệm sinh từ hợp âm). */
  looseLeft?: boolean;
}

export interface PracticeStats {
  total: number; // số note đã tới lượt (đã chấm hoặc đã lỡ)
  perfect: number;
  good: number;
  early: number;
  late: number;
  wrong: number;
  miss: number;
  accuracy: number; // 0..1
  combo: number;
  maxCombo: number;
}

/** Nhóm note bắt đầu gần như cùng lúc (hợp âm) mà wait mode phải chờ. */
export interface NoteGroup {
  start: number;
  noteIndices: number[];
  midis: number[];
  /** midi đã bấm đúng trong nhóm. */
  satisfied: number[];
}

export interface Matcher {
  /** Bắt đầu lại từ thời điểm `time` (seek / đổi bài / bật luyện tập). Xoá thống kê nếu clearStats. */
  reset(time: number, clearStats?: boolean): void;
  setOptions(opts: Partial<PracticeOptions>): void;
  /** Người chơi bấm phím tại thời gian bài `time`. Luôn trả về một kết quả. */
  noteOn(midi: number, time: number): NoteResult;
  /** Gọi mỗi frame: trả về các note đã quá cửa sổ mà chưa bấm ('miss'). Wait mode: không có miss. */
  advance(time: number): NoteResult[];
  /** Wait mode: nhóm chưa xong đầu tiên có start >= time - epsilon; null nếu hết bài. */
  currentGroup(time: number): NoteGroup | null;
  readonly stats: PracticeStats;
  dispose(): void;
}
