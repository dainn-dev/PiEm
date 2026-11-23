import { useEffect, useRef, useState } from 'react';
import type { MicListener, MicSensitivity } from '../input/mic/MicListener';
import { Toggle } from './MidiPanel';
import { Segmented, type SegOption } from './Segmented';
import { t } from '../i18n';

const SENSITIVITY = (): SegOption<MicSensitivity>[] => [
  { value: 'low', label: t('Thấp'), title: t('Ít nhận nhầm hơn (phòng ồn, đàn to)') },
  { value: 'mid', label: t('Vừa'), title: t('Mặc định') },
  { value: 'high', label: t('Cao'), title: t('Nhận cả nốt đánh nhẹ (phòng yên tĩnh, micro xa đàn)') },
];

function useMic(mic: MicListener): void {
  const [, setTick] = useState(0);
  useEffect(() => mic.onChange(() => setTick((n) => n + 1)), [mic]);
}

/** Thanh mức âm micro, vẽ thẳng lên DOM mỗi frame. */
function LevelMeter({ mic }: { mic: MicListener }) {
  const barRef = useRef<HTMLDivElement>(null);
  const tuneRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const db = mic.levelDb;
      const pct = Math.max(0, Math.min(100, ((db + 70) / 60) * 100));
      if (barRef.current) {
        barRef.current.style.width = `${pct}%`;
        barRef.current.dataset.hot = db > -6 ? '1' : '';
      }
      if (tuneRef.current) tuneRef.current.textContent = `A4 = ${mic.a4.toFixed(1)} Hz`;
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [mic]);
  return (
    <>
      <div className="mic-meter" title={t('Mức âm micro: đánh đàn, thanh nên lên khoảng 2/3')}>
        <div ref={barRef} className="mic-meter-bar" />
      </div>
      <div className="mic-tune">
        <span>
          {t('Lên dây đàn:')} <span ref={tuneRef} />
        </span>
        <button
          type="button"
          className="btn tiny"
          title={t('Đo lại độ lệch chuẩn của đàn từ đầu')}
          onClick={(e) => {
            e.currentTarget.blur();
            mic.resetTuning();
          }}
        >
          {t('Đo lại')}
        </button>
      </div>
    </>
  );
}

/** Mục "Nghe qua micro" trong bảng Cài đặt. */
export function MicSettings({ mic }: { mic: MicListener }) {
  useMic(mic);
  const [devices, setDevices] = useState<{ id: string; name: string }[]>([]);
  const s = mic.settings;
  useEffect(() => {
    if (mic.status !== 'on') return;
    void mic.listDevices().then(setDevices);
  }, [mic, mic.status]);

  if (!mic.supported) {
    return <p className="settings-note">{t('Trình duyệt / thiết bị này không cho dùng micro (cần trang HTTPS hoặc bản app).')}</p>;
  }
  return (
    <div className="mic-settings">
      <Toggle
        checked={s.enabled}
        onChange={(enabled) => mic.set({ enabled })}
        label={t('Nghe tiếng đàn qua micro')}
        hint={t('Cho đàn cơ hoặc đàn không cắm được dây. Đàn có cổng USB / MIDI nên dùng dây: chính xác và nhanh hơn.')}
      />
      {mic.status === 'starting' && <p className="settings-note">{t('Đang mở micro…')}</p>}
      {mic.status === 'error' && <p className="midi-note">{mic.error}</p>}
      {mic.status === 'on' && (
        <>
          <LevelMeter mic={mic} />
          {devices.length > 1 && (
            <label className="midi-field">
              <span className="label">Micro</span>
              <select
                value={s.deviceId ?? ''}
                onChange={(e) => mic.set({ deviceId: e.target.value || null })}
              >
                <option value="">{t('Mặc định')}</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {s.enabled && (
        <Segmented label={t('Độ nhạy')} options={SENSITIVITY()} value={s.sensitivity} onSelect={(sensitivity) => mic.set({ sensitivity })} />
      )}
      <p className="settings-note">
        {t('Đặt máy gần đàn. Khi luyện một tay mà app phát tay còn lại qua loa, nên dùng tai nghe để micro chỉ nghe tiếng đàn. Khi luyện tập / chờ phím, app biết trước nốt sắp tới nên nhận chính xác hơn khi chơi tự do.')}
      </p>
    </div>
  );
}

/** Nút trạng thái micro (cạnh nút đàn MIDI), chỉ hiện khi đang bật nghe qua micro. */
/**
 * Nút tai ở màn đàn (cạnh nút đàn MIDI): xanh = đang nghe tiếng đàn qua micro (mặc định), vòng sáng theo mức âm.
 * Bấm khi đang nghe → tắt micro, chuyển sang đàn MIDI (chưa kết nối đàn MIDI thì mở cài đặt đàn MIDI). Bấm khi đang
 * tắt → nghe qua micro lại.
 */
export function EarButton({ mic, midiConnected, onOpenMidi }: { mic: MicListener; midiConnected: () => boolean; onOpenMidi: () => void }) {
  useMic(mic);
  const ringRef = useRef<HTMLSpanElement>(null);
  const on = mic.settings.enabled;
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!ringRef.current) return;
      const level = Math.max(0, Math.min(1, (mic.levelDb + 60) / 50));
      ringRef.current.style.transform = `scale(${0.7 + level * 0.5})`;
      ringRef.current.style.opacity = String(0.15 + level * 0.6);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [mic, on]);
  const status = mic.status;
  const error = on && status === 'error';
  return (
    <button
      type="button"
      className={`btn ear-btn${on ? ' on' : ''}${error ? ' error' : ''}`}
      aria-pressed={on}
      title={
        error
          ? `Micro: ${mic.error}`
          : on
            ? t('Đang nghe qua micro — bấm để dùng đàn MIDI')
            : t('Đang dùng đàn MIDI — bấm để nghe qua micro')
      }
      onClick={(e) => {
        e.currentTarget.blur();
        if (on) {
          mic.set({ enabled: false });
          if (!midiConnected()) onOpenMidi();
        } else mic.set({ enabled: true });
      }}
    >
      {on && <span ref={ringRef} className="ear-level" aria-hidden />}
      <IconEar />
    </button>
  );
}

const IconEar = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M6 9a6 6 0 1 1 12 0c0 3.2-2.3 4.3-3.4 5.9-.9 1.3-1 2.6-2.1 3.6A3 3 0 0 1 7.5 17" />
    <path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 1.6-1.6 2.1-1.6 3.6" />
  </svg>
);

export function MicStatusButton({ mic, onOpen }: { mic: MicListener; onOpen: () => void }) {
  useMic(mic);
  const dotRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!dotRef.current) return;
      const level = Math.max(0, Math.min(1, (mic.levelDb + 60) / 50));
      dotRef.current.style.transform = `scale(${0.6 + level * 0.9})`;
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [mic]);
  if (!mic.settings.enabled) return null;
  const status = mic.status;
  return (
    <button
      type="button"
      className={`btn mic-btn ${status}`}
      title={status === 'error' ? `Micro: ${mic.error}` : status === 'on' ? t('Đang nghe tiếng đàn qua micro') : t('Đang mở micro…')}
      onClick={(e) => {
        e.currentTarget.blur();
        onOpen();
      }}
    >
      <IconMic />
      <span ref={dotRef} className="mic-dot" aria-hidden />
    </button>
  );
}

const IconMic = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
  </svg>
);
