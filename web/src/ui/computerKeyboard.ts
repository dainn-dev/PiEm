// Chơi bằng bàn phím máy tính để test khi không có đàn bên cạnh.
// Hàng A S D F G H J K L ; = phím trắng, hàng W E T Y U O P = phím đen. Z / X đổi octave.
const LAYOUT: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7,
  KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16,
};

export function bindComputerKeyboard(
  noteOn: (midi: number) => void,
  noteOff: (midi: number) => void,
  onOctave?: (base: number) => void,
): () => void {
  let base = 60; // C4
  const held = new Map<string, number>();

  const down = (e: KeyboardEvent) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'KeyZ' || e.code === 'KeyX') {
      base = Math.min(96, Math.max(24, base + (e.code === 'KeyZ' ? -12 : 12)));
      onOctave?.(base);
      return;
    }
    const offset = LAYOUT[e.code];
    if (offset === undefined || held.has(e.code)) return;
    const midi = base + offset;
    held.set(e.code, midi);
    noteOn(midi);
  };

  const up = (e: KeyboardEvent) => {
    const midi = held.get(e.code);
    if (midi === undefined) return;
    held.delete(e.code);
    noteOff(midi);
  };

  const blur = () => {
    for (const midi of held.values()) noteOff(midi);
    held.clear();
  };

  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', blur);
  return () => {
    blur();
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    window.removeEventListener('blur', blur);
  };
}
