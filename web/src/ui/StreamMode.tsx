// Chế độ dạy online / phát trực tiếp: ẩn mọi giao diện, chỉ còn đàn 3D + bàn tay trên nền một màu để OBS tách nền
// (chroma key) rồi đè lên hình camera; tên hợp âm / nốt đang bấm hiện lớn ở góc trên bên trái.
//
// Phần cài đặt (màu nền, tên hợp âm) lưu localStorage; bản thân chế độ không lưu — mở app luôn ở màn bình thường.

import { useEffect, useRef, useState } from 'react';
import { detectChord, pcName } from '../compose/harmony';
import type { TappedInputRouter } from '../compose/ComposeController';
import { t } from '../i18n';
import { Toggle } from './MidiPanel';
import { Segmented } from './Segmented';

export type StreamBackground = 'green' | 'magenta' | 'black';

export interface StreamSettings {
  background: StreamBackground;
  /** Hiện tên hợp âm / nốt đang bấm. */
  chord: boolean;
}

/** Màu nền (sRGB). Xanh lá kiểu phông xanh truyền hình — bộ lọc Chroma Key mặc định của OBS nhận ngay. */
export const STREAM_BG: Record<StreamBackground, number> = { green: 0x00b140, magenta: 0xff00ff, black: 0x000000 };

const KEY = 'piem.stream';
const DEFAULTS: StreamSettings = { background: 'green', chord: true };

export function loadStreamSettings(): StreamSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<StreamSettings>;
    return {
      background: v.background && v.background in STREAM_BG ? v.background : DEFAULTS.background,
      chord: typeof v.chord === 'boolean' ? v.chord : DEFAULTS.chord,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveStreamSettings(s: StreamSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // không lưu được thì thôi
  }
}

/** Tên nốt kèm quãng tám, vd. "C♯4". */
const noteLabel = (midi: number) => `${pcName(midi % 12)}${Math.floor(midi / 12) - 1}`;

/** Chữ hiện cho các phím đang giữ: hợp âm nếu nhận ra (≥ 3 nốt khác tên), không thì tên các nốt. */
export function heldLabel(midis: readonly number[]): { main: string; sub: string } | null {
  if (!midis.length) return null;
  const sorted = [...midis].sort((a, b) => a - b);
  const chord = detectChord(sorted);
  const notes = sorted.map(noteLabel).join(' ');
  if (chord) return { main: chord.symbol, sub: notes };
  if (sorted.length <= 4) return { main: notes, sub: '' };
  return { main: `${noteLabel(sorted[0])} … ${noteLabel(sorted[sorted.length - 1])}`, sub: t('{n} nốt', { n: sorted.length }) };
}

// ───────────────────────── lớp phủ khi đang ở chế độ dạy online ─────────────────────────

/** Giữ tên hợp âm sau khi nhả phím một chút (hợp âm rải / đổi thế bấm không bị nháy trống). */
const HOLD_MS = 700;
/** Nút thoát hiện khi rê chuột, ẩn sau khoảng này. */
const EXIT_IDLE_MS = 2200;

export function StreamOverlay({
  router,
  settings,
  onExit,
}: {
  router: TappedInputRouter;
  settings: StreamSettings;
  onExit: () => void;
}) {
  const [label, setLabel] = useState<{ main: string; sub: string } | null>(null);
  const [fading, setFading] = useState(false);
  const [controls, setControls] = useState(true);
  const clearTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!settings.chord) {
      setLabel(null);
      return;
    }
    const off = router.tap(() => {
      const held = [...router.userKeys.keys()];
      window.clearTimeout(clearTimer.current);
      if (held.length) {
        setLabel(heldLabel(held));
        setFading(false);
      } else {
        setFading(true);
        clearTimer.current = window.setTimeout(() => setLabel(null), HOLD_MS);
      }
    });
    return () => {
      off();
      window.clearTimeout(clearTimer.current);
    };
  }, [router, settings.chord]);

  // Nút thoát + gợi ý: hiện lúc mới vào và khi rê chuột, tự ẩn để không lọt vào hình phát.
  useEffect(() => {
    let timer = window.setTimeout(() => setControls(false), EXIT_IDLE_MS * 2);
    const onMove = () => {
      setControls(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setControls(false), EXIT_IDLE_MS);
    };
    window.addEventListener('pointermove', onMove);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', onMove);
    };
  }, []);

  return (
    <div className={`stream-overlay${controls ? ' show-controls' : ''}`}>
      {label && (
        <div className={`stream-chord${fading ? ' fading' : ''}`} aria-live="polite">
          <span className="stream-chord-main">{label.main}</span>
          {label.sub && <span className="stream-chord-sub">{label.sub}</span>}
        </div>
      )}
      <div className="stream-controls">
        <span className="stream-hint">{t('Chế độ dạy online · Esc hoặc I để thoát')}</span>
        <button type="button" className="btn" onClick={(e) => (e.currentTarget.blur(), onExit())}>
          {t('Thoát')}
        </button>
      </div>
    </div>
  );
}

// ───────────────────────── mục trong Cài đặt ─────────────────────────

export function StreamSettingsPanel({
  settings,
  onChange,
  onStart,
}: {
  settings: StreamSettings;
  onChange: (s: StreamSettings) => void;
  onStart: () => void;
}) {
  return (
    <div className="stream-settings">
      <p className="settings-note">
        {t('Ẩn giao diện, chỉ còn đàn và bàn tay trên nền một màu. Trong OBS, thêm cửa sổ PiEm rồi dùng bộ lọc Chroma Key để đè đàn lên hình camera.')}
      </p>
      <Segmented<StreamBackground>
        label={t('Màu nền')}
        options={[
          { value: 'green', label: t('Xanh lá'), title: t('Phông xanh — bộ lọc Chroma Key của OBS nhận mặc định') },
          { value: 'magenta', label: t('Hồng'), title: t('Dùng khi phông xanh lẫn với màu trong hình') },
          { value: 'black', label: t('Đen'), title: t('Không tách nền: đặt đàn thành một khung riêng') },
        ]}
        value={settings.background}
        onSelect={(background) => onChange({ ...settings, background })}
      />
      <Toggle
        checked={settings.chord}
        onChange={(chord) => onChange({ ...settings, chord })}
        label={t('Hiện tên hợp âm đang bấm')}
        hint={t('Bấm từ 3 nốt: tên hợp âm (C, Am/E, G7…); ít hơn: tên nốt')}
      />
      <button type="button" className="btn primary stream-start" onClick={(e) => (e.currentTarget.blur(), onStart())}>
        {t('Bật chế độ dạy online')}
      </button>
      <details className="stream-obs">
        <summary>{t('Cài đặt OBS')}</summary>
        <ol>
          <li>{t('Sources → + → Window Capture → chọn cửa sổ PiEm.')}</li>
          <li>{t('Chuột phải nguồn đó → Filters → + → Chroma Key → Key Color Type: Green (hoặc Magenta nếu chọn nền hồng).')}</li>
          <li>{t('Kéo nguồn PiEm lên trên nguồn camera, thu nhỏ và đặt ở mép dưới hình.')}</li>
          <li>{t('Zoom: OBS → Start Virtual Camera, trong Zoom chọn camera "OBS Virtual Camera".')}</li>
        </ol>
      </details>
    </div>
  );
}
