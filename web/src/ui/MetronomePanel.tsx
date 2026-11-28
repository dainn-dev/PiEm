import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MAX_BPM, MIN_BPM, type BeatState, type ClickVolume } from '../audio/metronome';
import { METERS, type MetronomeController, type MetronomeMode } from '../audio/MetronomeController';
import { announcePopover, onOtherPopover } from './format';
import { Toggle } from './MidiPanel';
import { Segmented, type SegOption } from './Segmented';
import { t } from '../i18n';

const MODES = (): SegOption<MetronomeMode>[] => [
  { value: 'song', label: t('Theo bài'), title: t('Gõ theo số chỉ nhịp và tempo của bài khi đang phát (khớp tốc độ, lặp A–B)') },
  { value: 'free', label: t('Tự do'), title: t('Nhịp cố định theo BPM, chạy độc lập với bài') },
];

const VOLUMES = (): SegOption<ClickVolume>[] => [
  { value: 'low', label: t('Nhỏ'), title: t('Tiếng gõ nhỏ') },
  { value: 'mid', label: t('Vừa'), title: t('Tiếng gõ vừa') },
  { value: 'high', label: t('To'), title: t('Tiếng gõ to') },
];

const meterKey = (beats: number, beatType: number) => `${beats}/${beatType}`;
const METER_OPTIONS = (): SegOption<string>[] =>
  METERS.map(([b, bt]) => ({
    value: meterKey(b, bt),
    label: meterKey(b, bt),
    title: t('Số chỉ nhịp {m}', { m: meterKey(b, bt) }),
  }));

/**
 * Nút "Gõ nhịp" trên thanh điều khiển + bảng nổi phía trên: bật/tắt, theo bài / tự do (BPM − / +, gõ tay,
 * số chỉ nhịp), âm lượng, đếm vào, đèn nhịp. Đèn nhịp đọc controller.current() mỗi frame, không qua state React.
 */
export function MetronomeButton({ controller }: { controller: MetronomeController }) {
  const [, setTick] = useState(0);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const flashRef = useRef<HTMLSpanElement>(null);
  const dotsRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);

  useEffect(() => controller.onChange(() => setTick((n) => n + 1)), [controller]);

  // Đèn nhịp: chấm nhỏ trên nút + dãy chấm theo phách trong bảng.
  useEffect(() => {
    let raf = 0;
    let last = '';
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const b = controller.current();
      const key = b ? `${b.beat}/${b.beats}/${b.kind}/${b.countIn ? 1 : 0}` : '';
      if (key === last) return;
      last = key;
      paint(b, flashRef.current, dotsRef.current, labelRef.current);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [controller, open]);

  // Mở bảng khác (⋯ …) → đóng bảng này, khỏi đè lên nhau.
  useEffect(() => onOtherPopover('metro', () => setOpen(false)), []);
  useEffect(() => {
    if (open) announcePopover('metro');
  }, [open]);

  // Bấm ra ngoài / Esc → đóng bảng.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const s = controller.settings;
  const mode = controller.effectiveMode;
  const songAvailable = controller.songAvailable;

  return (
    <div className="metro" ref={wrapRef}>
      <button
        type="button"
        className={`btn metro-btn${s.enabled ? ' active' : ''}`}
        title={s.enabled ? t('Gõ nhịp: đang bật') : t('Gõ nhịp')}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={(e) => {
          e.currentTarget.blur();
          setOpen((o) => !o);
        }}
      >
        <IconMetronome />
        {t('Gõ nhịp')}
        <span ref={flashRef} className="metro-flash" aria-hidden />
      </button>
      {open && (
        <div className="metro-pop" role="dialog" aria-label={t('Gõ nhịp')}>
          <div className="metro-head">
            <span className="metro-title">{t('Gõ nhịp')}</span>
            <span ref={labelRef} className="metro-count" aria-live="polite" />
            <Toggle checked={s.enabled} onChange={(enabled) => controller.set({ enabled })} label={t('Bật')} />
          </div>

          <div ref={dotsRef} className="metro-dots" aria-hidden />

          <Segmented label={t('Nhịp')} options={MODES()} value={s.mode} onSelect={(m) => controller.set({ mode: m })} />

          {s.mode === 'song' && (
            <p className="metro-note">
              {songAvailable
                ? t('Theo số chỉ nhịp và tempo của bài, chỉ kêu khi bài đang phát.')
                : t('Bài này không có thông tin ô nhịp (hoặc chưa mở bài) — đang gõ tự do theo BPM bên dưới.')}
            </p>
          )}

          {mode === 'free' && (
            <>
              <div className="metro-row">
                <span className="label">BPM</span>
                <div className="metro-bpm">
                  <StepBtn title={t('Chậm hơn')} disabled={s.bpm <= MIN_BPM} onClick={() => controller.set({ bpm: s.bpm - 1 })}>
                    −
                  </StepBtn>
                  <span className="metro-bpm-value">{s.bpm}</span>
                  <StepBtn title={t('Nhanh hơn')} disabled={s.bpm >= MAX_BPM} onClick={() => controller.set({ bpm: s.bpm + 1 })}>
                    +
                  </StepBtn>
                </div>
                <button
                  type="button"
                  className="btn metro-tap"
                  title={t('Gõ đều vài lần theo nhịp muốn chọn để đặt BPM')}
                  onPointerDown={(e) => {
                    e.preventDefault(); // tính nhịp lúc chạm xuống (chính xác hơn lúc nhả)
                    controller.tap();
                  }}
                >
                  {t('Gõ tay')}
                </button>
              </div>
              <Segmented
                label={t('Số chỉ nhịp')}
                options={METER_OPTIONS()}
                value={meterKey(s.beats, s.beatType)}
                onSelect={(v) => {
                  const [beats, beatType] = v.split('/').map(Number);
                  controller.set({ beats, beatType });
                }}
              />
            </>
          )}

          <Segmented label={t('Âm lượng')} options={VOLUMES()} value={s.volume} onSelect={(volume) => controller.set({ volume })} />

          <Toggle
            checked={s.countIn}
            onChange={(countIn) => controller.set({ countIn })}
            label={t('Đếm vào trước khi phát')}
            hint={t('Gõ một ô nhịp rồi bài mới bắt đầu (kể cả khi tắt gõ nhịp)')}
          />
        </div>
      )}
    </div>
  );
}

/** Vẽ đèn nhịp trực tiếp lên DOM (mỗi frame có đổi phách). */
function paint(b: BeatState | null, flash: HTMLElement | null, dots: HTMLElement | null, label: HTMLElement | null) {
  if (flash) flash.dataset.kind = b ? (b.kind === 0 ? 'accent' : 'beat') : '';
  if (label) label.textContent = b?.countIn ? t('Đếm vào {n}', { n: b.beat + 1 }) : '';
  if (!dots) return;
  const n = b?.beats ?? 0;
  if (dots.childElementCount !== n) {
    dots.replaceChildren(...Array.from({ length: n }, () => document.createElement('span')));
  }
  Array.from(dots.children).forEach((el, i) => {
    (el as HTMLElement).dataset.on = b && i === b.beat ? (b.kind === 0 ? 'accent' : 'beat') : '';
  });
}

function StepBtn({ children, title, disabled, onClick }: { children: ReactNode; title: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="btn metro-step"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

/** Máy đếm nhịp kiểu quả lắc. */
const IconMetronome = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
    <path d="M9.2 3.5h5.6L19 20.5H5z" />
    <path d="M6.4 15.5h11.2" />
    <path d="M12 15.5 16.8 6.2" />
  </svg>
);
