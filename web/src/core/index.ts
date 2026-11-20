// piano-core (Rust) biên dịch sang WASM; file trong ../wasm do `npm run wasm` sinh ra.
import init, * as wasm from '../wasm/piano_core';
import type { Matcher, PracticeOptions } from './practice';
import { WasmMatcher } from './practiceMatcher';
import type { Song } from './song';

export type Core = typeof wasm;

let ready: Promise<Core> | null = null;

export function loadCore(): Promise<Core> {
  ready ??= init().then(() => wasm);
  return ready;
}

/** Đọc file MIDI (.mid) thành Song. Ném Error (thông báo tiếng Việt) nếu file hỏng hoặc không có note. */
export async function parseMidi(bytes: Uint8Array, name: string): Promise<Song> {
  const core = await loadCore();
  return core.parse_midi(bytes, name) as Song;
}

/**
 * Đọc MusicXML (.mxl nén, .musicxml, .xml) thành Song: chọn part piano (khuông trên = tay phải),
 * mở dấu lặp, kèm `measures` (theo thứ tự phát) và `warnings` cho màn hình kiểm tra.
 * Ném Error (thông báo tiếng Việt) nếu file hỏng hoặc không có note.
 */
export async function parseMusicXml(bytes: Uint8Array, name: string): Promise<Song> {
  const core = await loadCore();
  return core.parse_musicxml(bytes, name) as Song;
}

/** Chuỗi MusicXML (đã giải nén nếu là .mxl), để OSMD hiển thị. */
export async function musicXmlText(bytes: Uint8Array): Promise<string> {
  const core = await loadCore();
  return core.musicxml_text(bytes);
}

/**
 * Gán ngón tự động (quy hoạch động theo mô hình chi phí kiểu Parncutt, xem
 * crates/piano-core/src/fingering): trả về Song mới cùng dạng, note cùng thứ tự, mọi note có
 * `finger`. Ngón đã có (in trên bản nhạc) được giữ nguyên và dùng làm ràng buộc. Mỗi tay tính
 * riêng theo `note.hand`.
 */
export async function assignFingering(song: Song): Promise<Song> {
  const core = await loadCore();
  return core.assign_fingering(song) as Song;
}

/**
 * Dựng bản nhạc MusicXML từ Song (dùng cho bài MIDI, để panel bản nhạc vẽ được khuông): 1 part Piano, 2 khuông
 * (trên = tay phải, dưới = tay trái), mỗi phần tử `song.measures` thành đúng một ô nhịp nên con trỏ đồng bộ như bài
 * MusicXML. Lượng tử hoá theo lưới ô nhịp (1/16, tự nhận liên ba), đoán giọng, tách bè, dấu nối qua vạch nhịp.
 * Xem crates/piano-core/src/notation.
 */
export async function songToMusicXml(song: Song): Promise<string> {
  const core = await loadCore();
  return core.song_to_musicxml(song);
}

/** Phần mở rộng file bản nhạc đọc được. */
export const SCORE_EXTENSIONS = ['.mid', '.midi', '.mxl', '.musicxml', '.xml'] as const;

/**
 * Đọc file bản nhạc theo phần mở rộng của `name`: .mid/.midi → parseMidi; .mxl/.musicxml/.xml →
 * parseMusicXml. Không có phần mở rộng quen thuộc thì đoán theo nội dung (header "MThd" = MIDI).
 */
export async function parseScoreFile(bytes: Uint8Array, name: string): Promise<Song> {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  const base = dot > 0 ? name.slice(0, dot) : name;
  if (ext === '.mid' || ext === '.midi') return parseMidi(bytes, base);
  if (ext === '.mxl' || ext === '.musicxml' || ext === '.xml') return parseMusicXml(bytes, base);
  const isMidi = bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64;
  return isMidi ? parseMidi(bytes, name) : parseMusicXml(bytes, name);
}

/**
 * Tạo bộ chấm điểm luyện tập cho `song` (logic Rust, xem crates/piano-core/src/practice.rs).
 * Bắt đầu như reset(0, true). Gọi dispose() khi bỏ để giải phóng bộ nhớ WASM.
 */
export async function createMatcher(song: Song, opts: PracticeOptions): Promise<Matcher> {
  const core = await loadCore();
  return new WasmMatcher(new core.PracticeMatcher(song, opts));
}
