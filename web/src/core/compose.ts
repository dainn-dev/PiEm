// Phần Rust của chế độ Sáng tác (crates/piano-core/src/compose) qua WASM: xuất MusicXML / MIDI, nhập MIDI / MusicXML
// thành bài sáng tác, gộp 3 chiều khi đồng bộ, thứ tự phát khi có dấu lặp. Mọi hàm ném Error (thông báo tiếng Việt)
// khi dữ liệu / file hỏng.
import type { Composition } from '../compose/types';
import { type Core, loadCore } from './index';

export interface MergeResult {
  merged: Composition;
  /** Có chỗ hai phía sửa khác nhau (đã tự lấy phía có `modified` lớn hơn) → nên giữ "Bản xung đột". */
  conflict: boolean;
}

/** Một ô trong thứ tự phát. */
export interface PlayMeasure {
  /** Chỉ số ô VIẾT (0-based) trong lưới ô nhịp dựng từ `meters`, kéo tới hết nội dung (kể cả ô mang dấu lặp). */
  measure: number;
  /** Tick viết đầu ô. */
  startTick: number;
  /** Tick viết cuối ô (không tính). */
  endTick: number;
}

/** Thứ tự phát các ô của bài (dấu lặp / khung volta / D.C. / D.S. / Coda / Fine đã trải ra). */
export interface PlayOrder {
  /** Theo thứ tự PHÁT. Bài không có `bars` → mọi ô theo thứ tự viết. */
  order: PlayMeasure[];
  /** Vấn đề khi trải (tiếng Việt), vd D.S. không có segno, vòng lặp vô hạn; `measure` = ô viết liên quan. */
  problems: { message: string; measure?: number }[];
}

/** Module WASM đã nạp xong (để có bản đồng bộ của các hàm nhẹ). */
let readyCore: Core | null = null;

async function core(): Promise<Core> {
  const c = await loadCore();
  readyCore = c;
  return c;
}

/** Kiểm tra bài đúng hợp đồng types.ts (tick ≥ 0, dur > 0, nhịp / tempo đầu ở tick 0, nhịp ở đầu ô, dấu lặp…). Ném Error nếu sai. */
export async function validateComposition(c: Composition): Promise<void> {
  (await core()).validate_composition(c);
}

/**
 * MusicXML (score-partwise 4.0) của cả bài: mọi bè (kể cả bè tắt tiếng), piano 2 khuông, khoá theo bè, nhạc cụ dịch
 * giọng, khuông bộ gõ, lời (nhiều lời), hợp âm, chữ đoạn, chữ, cường độ, đổi nhịp / giọng / tempo, ngón, pedal, dấu
 * lặp / khung volta / segno / coda / D.C. / D.S. / To Coda / Fine (giữ thứ tự viết).
 * Không kiểm tra hợp lệ (giá trị lạ được kẹp) để khuông vẫn vẽ được khi đang sửa dở.
 */
export async function compositionToMusicXml(c: Composition): Promise<string> {
  return (await core()).composition_to_musicxml(c);
}

/**
 * File MIDI (SMF type 1, PPQ 480) theo thứ tự PHÁT (dấu lặp được trải ra; lượt thứ k của một ô dùng lời dòng k nếu
 * có): track 0 = tên bài, tempo, nhịp, hoá biểu, chú thích (đoạn = Marker, hợp âm = CuePoint, chữ = Text); mỗi bè một
 * track (piano 2 khuông = 2 track tay phải / trái cùng kênh), program, kênh (trống = kênh 10), âm lượng CC7, pan
 * CC10, pedal CC64, lời 1 dạng meta Lyric.
 */
export async function compositionToMidi(c: Composition): Promise<Uint8Array> {
  return (await core()).composition_to_midi(c);
}

/**
 * Đọc file MIDI thành bài sáng tác: mỗi (track, kênh) có nốt một bè, kênh 10 → trống, track piano → bè 2 khuông (tách
 * tay theo tên track hoặc tự động), tempo map / nhịp / hoá biểu từ file, tick đổi về PPQ 480. Id: p1…, n1…, m1….
 * `created` / `modified` = 0 → người gọi tự đặt.
 */
export async function importMidiComposition(bytes: Uint8Array, name: string): Promise<Composition> {
  return (await core()).import_midi_composition(bytes, name) as Composition;
}

/**
 * Đọc MusicXML (.mxl / .musicxml / .xml) thành bài sáng tác: mọi part kèm lời, hợp âm, đoạn, cường độ, ngón, pedal.
 * Nốt giữ thứ tự VIẾT; dấu lặp / khung volta / segno / coda / D.C. / D.S. / To Coda / Fine thành `bars` (id b1…),
 * khi phát trải ra như bản phát MusicXML. `created` / `modified` = 0 → người gọi tự đặt.
 */
export async function importMusicXmlComposition(bytes: Uint8Array, name: string): Promise<Composition> {
  return (await core()).import_musicxml_composition(bytes, name) as Composition;
}

/** Gộp 3 chiều theo id (bản chung gần nhất ↔ bản máy ↔ bản máy chủ); dấu lặp gộp theo tick, bám vạch nhịp. */
export async function merge3(base: Composition, local: Composition, remote: Composition): Promise<MergeResult> {
  return (await core()).merge3(base, local, remote) as MergeResult;
}

/**
 * Thứ tự phát các ô nhịp của bài (trải `bars` bằng đúng thuật toán của bản phát MusicXML). Không kiểm tra hợp lệ: dấu
 * lệch vạch nhịp được bám về vạch gần nhất.
 */
export async function compositionPlayOrder(c: Composition): Promise<PlayOrder> {
  return (await core()).composition_play_order(c) as PlayOrder;
}

/**
 * Như `compositionPlayOrder` nhưng đồng bộ (dùng trong vòng phát / vẽ). Trả `null` nếu module WASM chưa nạp xong — lần
 * gọi đó bắt đầu nạp, các lần sau sẽ có kết quả. Ném Error nếu object sai kiểu.
 */
export function compositionPlayOrderSync(c: Composition): PlayOrder | null {
  if (!readyCore) {
    void core().catch(() => undefined);
    return null;
  }
  return readyCore.composition_play_order(c) as PlayOrder;
}
