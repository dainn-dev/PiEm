/** 75.4 → "1:15" */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Sự kiện bàn phím đang gõ vào ô nhập (text, range…) thì không coi là phím tắt. */
export function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** 60 → "C4" */
export function noteName(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

/** 0.923 → "92%" */
export function formatPercent(ratio: number): string {
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

/** Các bảng nổi ở thanh dưới (bảng "⋯", Gõ nhịp…) chỉ mở một cái một lúc: bảng nào mở thì báo, các bảng khác tự đóng. */
const POPOVER_EVENT = 'piem:popover';

export function announcePopover(id: string): void {
  window.dispatchEvent(new CustomEvent(POPOVER_EVENT, { detail: id }));
}

/** Gọi `close` khi một bảng khác (id khác `self`) vừa mở. Trả về hàm huỷ đăng ký. */
export function onOtherPopover(self: string, close: () => void): () => void {
  const h = (e: Event) => {
    if ((e as CustomEvent<string>).detail !== self) close();
  };
  window.addEventListener(POPOVER_EVENT, h);
  return () => window.removeEventListener(POPOVER_EVENT, h);
}
