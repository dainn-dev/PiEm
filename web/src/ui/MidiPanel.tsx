import { useCallback, useEffect, useState } from 'react';
import type { MidiDevice, MidiService } from '../input/types';
import { t } from '../i18n';

const THROUGH_KEY = 'piem.midi.playThrough';

function loadFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function saveFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // Không lưu được (chế độ riêng tư…) → chỉ mất ghi nhớ, không ảnh hưởng chức năng.
  }
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Thiết bị đang kết nối, cập nhật khi cắm/rút hoặc đổi kết nối. */
function useConnected(service: MidiService) {
  const [input, setInput] = useState<MidiDevice | null>(service.input);
  const [output, setOutput] = useState<MidiDevice | null>(service.output);
  const sync = useCallback(() => {
    setInput(service.input);
    setOutput(service.output);
  }, [service]);
  useEffect(() => {
    sync();
    return service.onDevicesChanged(sync);
  }, [service, sync]);
  return { input, output, sync };
}

interface MidiStatusProps {
  service: MidiService;
  midiOut: boolean;
  onMidiOut: (on: boolean) => void;
  /** Mở bảng cài đặt ở mục Đàn MIDI. */
  onOpen: () => void;
}

/** Nút nhỏ ở thanh luyện tập: trạng thái đàn MIDI; bấm để mở mục Đàn MIDI trong bảng cài đặt. */
export function MidiStatusButton({ service, midiOut, onMidiOut, onOpen }: MidiStatusProps) {
  const { input, output } = useConnected(service);

  // Rút đàn (mất output) khi đang phát bài ra đàn → quay lại sampler của máy (kể cả khi bảng cài đặt đóng).
  useEffect(() => {
    if (midiOut && !output) onMidiOut(false);
  }, [midiOut, output, onMidiOut]);

  const status = !service.supported ? 'unsupported' : input ? 'on' : 'off';
  const label = !service.supported ? t('Không hỗ trợ MIDI') : input ? input.name : t('Chưa kết nối đàn');
  return (
    <button
      type="button"
      className="btn midi-btn"
      title={t('Đàn điện (USB/MIDI): mở cài đặt')}
      onClick={(e) => {
        e.currentTarget.blur();
        onOpen();
      }}
    >
      <span className={`midi-dot ${status}`} />
      <span className="midi-btn-text">{label}</span>
      {midiOut && (
        <span className="midi-out-tag" title={t('Đang phát bài ra đàn')}>
          OUT
        </span>
      )}
    </button>
  );
}

interface MidiSettingsProps {
  service: MidiService;
  /** Phát tiếng note từ đàn qua sampler của máy. */
  playThrough: boolean;
  onPlayThrough: (on: boolean) => void;
  /** Phát bài ra đàn qua MIDI out (true) hoặc qua sampler của máy (false). */
  midiOut: boolean;
  onMidiOut: (on: boolean) => void;
  onError: (text: string) => void;
}

/** Mục "Đàn MIDI" trong bảng cài đặt: chọn đầu vào/đầu ra, trạng thái kết nối, tuỳ chọn tiếng. */
export function MidiSettings({ service, playThrough, onPlayThrough, midiOut, onMidiOut, onError }: MidiSettingsProps) {
  const { input, output, sync } = useConnected(service);
  const [inputs, setInputs] = useState<MidiDevice[]>([]);
  const [outputs, setOutputs] = useState<MidiDevice[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    sync();
    if (!service.supported) return;
    try {
      const [ins, outs] = await Promise.all([service.listInputs(), service.listOutputs()]);
      setInputs(ins);
      setOutputs(outs);
    } catch (err) {
      onError(t('Không đọc được danh sách thiết bị MIDI: {e}', { e: errText(err) }));
    }
    sync();
  }, [service, onError, sync]);

  useEffect(() => {
    void refresh();
    return service.onDevicesChanged(() => void refresh());
  }, [service, refresh]);

  const connect = async (kind: 'input' | 'output', id: string) => {
    setBusy(true);
    try {
      if (kind === 'input') await service.connectInput(id || null);
      else await service.connectOutput(id || null);
    } catch (err) {
      onError(errText(err));
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  if (!service.supported) {
    return (
      <p className="midi-note">
        {t('Trình duyệt này không hỗ trợ Web MIDI. Dùng Chrome hoặc Edge (cho phép truy cập MIDI khi được hỏi), hoặc bản desktop.')}
      </p>
    );
  }

  return (
    <div className="midi-settings">
      <label className="midi-field">
        <span className="label">{t('Đầu vào')}</span>
        <select
          value={input?.id ?? ''}
          disabled={busy}
          onChange={(e) => {
            e.currentTarget.blur();
            void connect('input', e.target.value);
          }}
        >
          <option value="">{t('— Không dùng —')}</option>
          {inputs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <label className="midi-field">
        <span className="label">{t('Đầu ra')}</span>
        <select
          value={output?.id ?? ''}
          disabled={busy}
          onChange={(e) => {
            e.currentTarget.blur();
            void connect('output', e.target.value);
          }}
        >
          <option value="">{t('— Không dùng —')}</option>
          {outputs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <div className="midi-status">
        {inputs.length === 0 && outputs.length === 0
          ? t('Không thấy thiết bị nào — cắm đàn qua USB rồi bấm Làm mới.')
          : input
            ? t('Đang nghe: {name}', { name: input.name })
            : t('Chưa chọn đầu vào — chọn đàn để chơi và chấm điểm.')}
        <button
          type="button"
          className="btn midi-refresh"
          title={t('Quét lại thiết bị')}
          onClick={(e) => {
            e.currentTarget.blur();
            void refresh();
          }}
        >
          ↻ {t('Làm mới')}
        </button>
      </div>
      <Toggle
        checked={playThrough}
        onChange={(on) => {
          saveFlag(THROUGH_KEY, on);
          onPlayThrough(on);
        }}
        label={t('Phát tiếng phím đàn trên máy')}
        hint={t('Bật nếu đàn không có loa (vd. bàn phím MIDI controller)')}
      />
      <Toggle
        checked={midiOut}
        disabled={!output}
        onChange={onMidiOut}
        label={t('Phát bài ra đàn (MIDI out)')}
        hint={output ? t('Tay app phát sẽ kêu trên {name}', { name: output.name }) : t('Chọn đầu ra trước')}
      />
      <div className="label settings-backend">{t('Nền tảng: {b}', { b: service.backend })}</div>
    </div>
  );
}

/** Giá trị đã lưu của "Phát tiếng phím đàn trên máy" (mặc định tắt). */
export const loadPlayThrough = () => loadFlag(THROUGH_KEY);

interface ToggleProps {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}

export function Toggle({ checked, onChange, label, hint, disabled }: ToggleProps) {
  return (
    <label className={`toggle${disabled ? ' disabled' : ''}`} title={hint}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          e.currentTarget.blur();
          onChange(e.target.checked);
        }}
      />
      <span className="toggle-track" aria-hidden>
        <span className="toggle-thumb" />
      </span>
      <span className="toggle-text">
        {label}
        {hint && <span className="toggle-hint">{hint}</span>}
      </span>
    </label>
  );
}
