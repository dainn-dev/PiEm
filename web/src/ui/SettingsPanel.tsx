import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Player } from '../audio/Player';
import type { MidiService } from '../input/types';
import type { CameraRigApi } from '../scene/cameraTypes';
import { LAYOUT_LABEL, LAYOUT_TITLE, LAYOUTS, type SheetLayout } from '../score/SheetView';
import { CameraControls } from './CameraControls';
import { MidiSettings, Toggle } from './MidiPanel';
import { Segmented } from './Segmented';
import { AboutSettings } from './AboutSettings';
import type { UpdateManager } from '../platform/updater';
import type { MicListener } from '../input/mic/MicListener';
import { MicSettings } from './MicPanel';

export type SettingsSection = 'view' | 'sheet' | 'midi' | 'mic' | 'audio' | 'keys' | 'about';

const LATENCY_KEY = 'piem.latencyMs';
const LATENCY_MIN = -100;
const LATENCY_MAX = 400;

/** Bù độ trễ đã lưu (ms). */
export function loadLatencyMs(): number {
  try {
    const v = Number(localStorage.getItem(LATENCY_KEY));
    return Number.isFinite(v) ? Math.min(LATENCY_MAX, Math.max(LATENCY_MIN, v)) : 0;
  } catch {
    return 0;
  }
}

function saveLatencyMs(ms: number): void {
  try {
    localStorage.setItem(LATENCY_KEY, String(ms));
  } catch {
    // không lưu được thì thôi
  }
}

interface SettingsPanelProps {
  open: boolean;
  /** Mục cần cuộn tới khi mở (vd. bấm nút trạng thái đàn MIDI → 'midi'). */
  section: SettingsSection | null;
  onClose: () => void;
  rig: CameraRigApi;
  player: Player;
  hands: { visible: boolean; onToggle: (visible: boolean) => void };
  sheet: {
    available: boolean;
    open: boolean;
    onToggle: () => void;
    layout: SheetLayout;
    onLayout: (layout: SheetLayout) => void;
  };
  midi: {
    service: MidiService;
    playThrough: boolean;
    onPlayThrough: (on: boolean) => void;
    midiOut: boolean;
    onMidiOut: (on: boolean) => void;
  };
  onError: (text: string) => void;
  octave: number;
  updates: UpdateManager;
  mic: MicListener;
}

/**
 * Bảng cài đặt trượt ra từ bên phải: camera & bàn tay, bản nhạc, đàn MIDI, âm thanh, phím tắt.
 * Luôn gắn trong DOM (để trượt vào/ra mượt); khi đóng thì `inert` — không nhận focus, không nhận chuột.
 */
export function SettingsPanel(props: SettingsPanelProps) {
  const { open, section, onClose, rig, player, hands, sheet, midi, onError, octave, updates, mic } = props;
  const bodyRef = useRef<HTMLDivElement>(null);
  const [latency, setLatency] = useState(() => Math.round(player.latencyOffset * 1000));

  // Mở ở một mục → cuộn tới mục đó.
  useEffect(() => {
    if (!open || !section) return;
    const el = bodyRef.current?.querySelector(`[data-section="${section}"]`);
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [open, section]);

  // Esc đóng.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const changeLatency = (ms: number) => {
    setLatency(ms);
    player.latencyOffset = ms / 1000;
    saveLatencyMs(ms);
  };

  const measured = Math.round(Math.max(0, player.outputLatency - player.latencyOffset) * 1000);

  return (
    <>
      <div className={`settings-backdrop${open ? ' open' : ''}`} onPointerDown={onClose} aria-hidden="true" />
      <aside className={`settings${open ? ' open' : ''}`} aria-label="Cài đặt" aria-hidden={!open} inert={!open}>
        <header className="settings-head">
          <span className="settings-title">Cài đặt</span>
          <button
            type="button"
            className="btn tiny"
            title="Đóng (Esc)"
            onClick={(e) => (e.currentTarget.blur(), onClose())}
          >
            ✕
          </button>
        </header>
        <div className="settings-body" ref={bodyRef}>
          <Section id="view" title="Camera & bàn tay">
            <CameraControls rig={rig} hands={hands} />
          </Section>

          <Section id="sheet" title="Bản nhạc">
            <Toggle
              checked={sheet.open && sheet.available}
              disabled={!sheet.available}
              onChange={() => sheet.onToggle()}
              label="Hiện bản nhạc (N)"
              hint={sheet.available ? 'Bảng khuông nhạc có con trỏ chạy theo bài' : 'Mở một bài trước'}
            />
            <Segmented
              label="Cách hiện"
              options={LAYOUTS.map((l) => ({ value: l, label: LAYOUT_LABEL[l], title: LAYOUT_TITLE[l] }))}
              value={sheet.layout}
              onSelect={sheet.onLayout}
            />
            <p className="settings-note">
              Kéo thanh tiêu đề bảng để di chuyển, kéo cạnh / góc để đổi cỡ; nhấp đúp tiêu đề để về chỗ cũ.
            </p>
          </Section>

          <Section id="midi" title="Đàn MIDI">
            <MidiSettings
              service={midi.service}
              playThrough={midi.playThrough}
              onPlayThrough={midi.onPlayThrough}
              midiOut={midi.midiOut}
              onMidiOut={midi.onMidiOut}
              onError={onError}
            />
          </Section>

          <Section id="mic" title="Nghe qua micro">
            <MicSettings mic={mic} />
          </Section>
          <Section id="audio" title="Âm thanh">
            <label className="settings-range">
              <span className="settings-range-head">
                <span>Bù độ trễ tiếng / hình</span>
                <span className="value">
                  {latency > 0 ? '+' : ''}
                  {latency} ms
                </span>
              </span>
              <input
                type="range"
                min={LATENCY_MIN}
                max={LATENCY_MAX}
                step={10}
                value={latency}
                onChange={(e) => changeLatency(Number(e.target.value))}
                onPointerUp={(e) => e.currentTarget.blur()}
                onDoubleClick={() => changeLatency(0)}
              />
            </label>
            <p className="settings-note">
              Phím sáng sớm hơn tiếng (vd. tai nghe Bluetooth) → tăng giá trị. Máy đo được ~{measured} ms; nhấp đúp
              thanh trượt để về 0.
            </p>
          </Section>

          <Section id="keys" title="Phím tắt">
            <dl className="settings-keys">
              <Key k={<>A W S E D…</>} v={`Chơi đàn bằng bàn phím máy tính (Z / X đổi octave, đang C${octave})`} />
              <Key k="Space" v="Phát / dừng" />
              <Key k="← →" v="Tua 5 giây" />
              <Key k="Home" v="Về đầu bài" />
              <Key k="[ ]" v="Đặt điểm lặp A / B" />
              <Key k="\" v="Bỏ lặp" />
              <Key k="− =" v="Giảm / tăng tốc độ" />
              <Key k="1 2" v="Tắt tiếng tay trái / phải" />
              <Key k="M" v="Đổi chế độ luyện (Nghe / Luyện tập / Chờ phím)" />
              <Key k="N" v="Hiện / ẩn bản nhạc" />
              <Key k="C" v="Đổi chế độ camera" />
              <Key k="V" v="Đổi góc nhìn" />
              <Key k="B" v="Hiện / ẩn bàn tay" />
              <Key k="Esc" v="Đóng bảng cài đặt" />
            </dl>
            <p className="settings-note">Kéo nền để xoay camera · kéo minimap để dời khung nhìn.</p>
          </Section>

          <Section id="about" title="Thông tin & cập nhật">
            <AboutSettings updates={updates} />
          </Section>
        </div>
      </aside>
    </>
  );
}

function Section({ id, title, children }: { id: SettingsSection; title: string; children: ReactNode }) {
  return (
    <section className="settings-section" data-section={id}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Key({ k, v }: { k: ReactNode; v: string }) {
  return (
    <>
      <dt>
        <kbd>{k}</kbd>
      </dt>
      <dd>{v}</dd>
    </>
  );
}
