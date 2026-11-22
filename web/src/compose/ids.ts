// ID ngắn ngẫu nhiên cho bài sáng tác: tiền tố theo loại + chữ base64url (crypto.getRandomValues).
// ID chỉ cần duy nhất trong một bài (nốt, bè, mốc) hoặc giữa các bài của một người (bài); không mang nghĩa gì.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

/** Loại phần tử → tiền tố: c = bài, p = bè, n = nốt, m = mốc (đoạn / hợp âm / chữ), b = dấu lặp của ô (BarMarks). */
export type IdKind = 'c' | 'p' | 'n' | 'm' | 'b';

/** Số chữ ngẫu nhiên (6 bit / chữ): bài 16 chữ = 96 bit (đồng bộ giữa máy), còn lại 10 chữ = 60 bit. */
const LENGTH: Record<IdKind, number> = { c: 16, p: 10, n: 10, m: 10, b: 10 };

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const c = globalThis.crypto;
  if (c?.getRandomValues) c.getRandomValues(out);
  else for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

/** ID mới dạng "<tiền tố>_<chữ>" — vd. "n_Xq3…". 64 chữ nên lấy 6 bit thấp của mỗi byte vẫn đều. */
export function newId(kind: IdKind, length = LENGTH[kind]): string {
  const bytes = randomBytes(length);
  let s = kind + '_';
  for (let i = 0; i < length; i++) s += ALPHABET[bytes[i] & 63];
  return s;
}

export const compositionId = (): string => newId('c');
export const partId = (): string => newId('p');
export const noteId = (): string => newId('n');
export const markId = (): string => newId('m');
export const barId = (): string => newId('b');
