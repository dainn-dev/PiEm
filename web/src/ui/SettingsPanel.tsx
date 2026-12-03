import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Player } from '../audio/Player';
import type { MidiService } from '../input/types';
import type { CameraRigApi } from '../scene/cameraTypes';
import { layoutLabel, layoutTitle, LAYOUTS, type SheetLayout } from '../score/SheetView';
import { CameraControls } from './CameraControls';
import { MidiSettings, Toggle } from './MidiPanel';
import { Segmented } from './Segmented';
import { AboutSettings } from './AboutSettings';
import type { UpdateManager } from '../platform/updater';
import type { MicListener } from '../input/mic/MicListener';
import { MicSettings } from './MicPanel';
import { NoteNameControls } from './NoteFinderPanel';
import type { NoteNameSettings } from '../learn/notes';
import type { Trainer } from '../learn/Trainer';
import { NotificationSettings } from './NotificationSettings';
import { ProgressSettings } from './ProgressSettings';
import { ContentSettings } from './ContentSettings';
import { AccountPanel } from './AccountPanel';
import { t, setLang, useLang, type Lang } from '../i18n';
import { StreamSettingsPanel, type StreamSettings } from './StreamMode';
import { AppearanceSettings } from './AppearanceSettings';

export type SettingsSection =
  | 'lang'
  | 'look'
  | 'account'
  | 'view'
  | 'stream'
  | 'names'
  | 'progress'
  | 'notify'
  | 'content'
  | 'sheet'
  | 'midi'
  | 'mic'
  | 'audio'
  | 'keys'
  | 'about';

/**
 * Mục về đàn: chỉ hiện trong ngăn ⚙ ở màn đàn. Các mục còn lại (ngôn ngữ, tài khoản, tiến độ, nội dung, thông tin &
 * cập nhật) chỉ hiện ở trang Cài đặt của thư viện — hai nơi không trùng nhau.
 */
export const PIANO_SECTIONS: ReadonlySet<SettingsSection> = new Set<SettingsSection>(['view', 'stream', 'names', 'sheet', 'midi', 'mic', 'audio', 'keys']);

/** Không hiện ở đâu nữa: Bản nhạc (nút ở thanh phát + đầu bảng), Nghe qua micro (nút tai cạnh nút đàn MIDI). */
const REMOVED_SECTIONS: ReadonlySet<SettingsSection> = new Set<SettingsSection>(['sheet', 'mic']);

/** Mục nào được vẽ (theo variant: ngăn ⚙ ở màn đàn hay trang Cài đặt). */
const SectionFilter = createContext<(id: SettingsSection) => boolean>(() => true);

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
  noteNames: NoteNameSettings;
  onNoteNames: (patch: Partial<NoteNameSettings>) => void;
  trainer: Trainer;
  /** Chế độ dạy online (chỉ ở ngăn ⚙ của màn đàn). */
  stream?: { settings: StreamSettings; onChange: (s: StreamSettings) => void; onStart: () => void };
  /** drawer = bảng trượt từ phải (màn đàn); page = một trang trong thư viện (mục Cài đặt của thanh bên). */
  variant?: 'drawer' | 'page';
}

/**
 * Bảng cài đặt trượt ra từ bên phải: camera & bàn tay, bản nhạc, đàn MIDI, âm thanh, phím tắt.
 * Luôn gắn trong DOM (để trượt vào/ra mượt); khi đóng thì `inert` — không nhận focus, không nhận chuột.
 */
export function SettingsPanel(props: SettingsPanelProps) {
  const { section, onClose, rig, player, hands, sheet, midi, onError, octave, updates, mic, noteNames, onNoteNames, trainer } = props;
  const page = props.variant === 'page';
  const open = page || props.open;
  const lang = useLang();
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
    if (!open || page) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, page, onClose]);

  const changeLatency = (ms: number) => {
    setLatency(ms);
    player.latencyOffset = ms / 1000;
    saveLatencyMs(ms);
  };

  const measured = Math.round(Math.max(0, player.outputLatency - player.latencyOffset) * 1000);

  return (
    <>
      {!page && <div className={`settings-backdrop${open ? ' open' : ''}`} onPointerDown={onClose} aria-hidden="true" />}
      <SectionFilter.Provider value={page ? (id) => !PIANO_SECTIONS.has(id) : (id) => PIANO_SECTIONS.has(id) && !REMOVED_SECTIONS.has(id)}>
      <aside className={page ? 'settings settings-page' : `settings${open ? ' open' : ''}`} aria-label={t('Cài đặt')} aria-hidden={!open} inert={!open}>
        {!page && <header className="settings-head">
          <span className="settings-title">{t('Cài đặt đàn')}</span>
          <button
            type="button"
            className="btn tiny"
            title={t('Đóng (Esc)')}
            onClick={(e) => (e.currentTarget.blur(), onClose())}
          >
            ✕
          </button>
        </header>}
        <div className="settings-body" ref={bodyRef}>
          <Section id="lang" title={t('Ngôn ngữ · Language')}>
            <Segmented
              label={t('Ngôn ngữ')}
              options={[
                { value: 'vi', label: 'Tiếng Việt', title: 'Tiếng Việt' },
                { value: 'en', label: 'English', title: 'English' },
              ]}
              value={lang}
              onSelect={(l: Lang) => setLang(l)}
            />
          </Section>

          <Section id="look" title={t('Giao diện')}>
            <AppearanceSettings />
          </Section>

          <Section id="account" title={t('Tài khoản & đồng bộ')}>
            <AccountPanel trainer={trainer} />
          </Section>

          <Section id="view" title={t('Camera & bàn tay')}>
            <CameraControls rig={rig} hands={hands} />
          </Section>

          {props.stream && (
            <Section id="stream" title={t('Dạy online · OBS')}>
              <StreamSettingsPanel settings={props.stream.settings} onChange={props.stream.onChange} onStart={props.stream.onStart} />
            </Section>
          )}

          <Section id="names" title={t('Tên nốt')}>
            <NoteNameControls value={noteNames} onChange={onNoteNames} />
          </Section>

          <Section id="progress" title={t('Tiến độ học')}>
            <ProgressSettings trainer={trainer} />
          </Section>

          <Section id="notify" title={t('Thông báo')}>
            <NotificationSettings />
          </Section>

          <Section id="content" title={t('Nội dung bài học')}>
            <ContentSettings />
          </Section>

          <Section id="sheet" title={t('Bản nhạc')}>
            <Toggle
              checked={sheet.open && sheet.available}
              disabled={!sheet.available}
              onChange={() => sheet.onToggle()}
              label={t('Hiện bản nhạc (N)')}
              hint={sheet.available ? t('Bảng khuông nhạc có con trỏ chạy theo bài') : t('Mở một bài trước')}
            />
            <Segmented
              label={t('Cách hiện')}
              options={LAYOUTS.map((l) => ({ value: l, label: layoutLabel(l), title: layoutTitle(l) }))}
              value={sheet.layout}
              onSelect={sheet.onLayout}
            />
            <p className="settings-note">
              {t('Kéo thanh tiêu đề bảng để di chuyển, kéo cạnh / góc để đổi cỡ; nhấp đúp tiêu đề để về chỗ cũ.')}
            </p>
          </Section>

          <Section id="midi" title={t('Đàn MIDI')}>
            <MidiSettings
              service={midi.service}
              playThrough={midi.playThrough}
              onPlayThrough={midi.onPlayThrough}
              midiOut={midi.midiOut}
              onMidiOut={midi.onMidiOut}
              onError={onError}
            />
          </Section>

          <Section id="mic" title={t('Nghe qua micro')}>
            <MicSettings mic={mic} />
          </Section>
          <Section id="audio" title={t('Âm thanh')}>
            <label className="settings-range">
              <span className="settings-range-head">
                <span>{t('Bù độ trễ tiếng / hình')}</span>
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
              {t('Phím sáng sớm hơn tiếng (vd. tai nghe Bluetooth) → tăng giá trị. Máy đo được ~{ms} ms; nhấp đúp thanh trượt để về 0.', { ms: measured })}
            </p>
          </Section>

          <Section id="keys" title={t('Phím tắt')}>
            <dl className="settings-keys">
              <Key k={<>A W S E D…</>} v={t('Chơi đàn bằng bàn phím máy tính (Z / X đổi octave, đang C{o})', { o: octave })} />
              <Key k="Space" v={t('Phát / dừng')} />
              <Key k="← →" v={t('Tua 5 giây')} />
              <Key k="Home" v={t('Về đầu bài')} />
              <Key k="[ ]" v={t('Đặt điểm lặp A / B')} />
              <Key k="\" v={t('Bỏ lặp')} />
              <Key k="− =" v={t('Giảm / tăng tốc độ')} />
              <Key k="1 2" v={t('Tắt tiếng tay trái / phải')} />
              <Key k="M" v={t('Đổi chế độ luyện (Nghe / Luyện tập / Chờ phím)')} />
              <Key k="N" v={t('Hiện / ẩn bản nhạc')} />
              <Key k="C" v={t('Đổi chế độ camera')} />
              <Key k="V" v={t('Đổi góc nhìn')} />
              <Key k="B" v={t('Hiện / ẩn bàn tay')} />
              <Key k="I" v={t('Bật / tắt chế độ dạy online')} />
              <Key k="Esc" v={t('Đóng bảng cài đặt')} />
            </dl>
            <p className="settings-note">{t('Kéo nền để xoay camera · kéo minimap để dời khung nhìn.')}</p>
          </Section>

          <Section id="about" title={t('Thông tin & cập nhật')}>
            <AboutSettings updates={updates} />
          </Section>
        </div>
      </aside>
      </SectionFilter.Provider>
    </>
  );
}

function Section({ id, title, children }: { id: SettingsSection; title: string; children: ReactNode }) {
  const show = useContext(SectionFilter);
  if (!show(id)) return null;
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
