// Sau khi thu tự do: hiện nhịp độ app đoán, cho sửa khi đoán nhầm (÷2 / ×2 / gõ BPM) — mỗi lần đổi đặt lại nốt của bản
// thu theo nhịp mới (một bước hoàn tác).
import { useEffect, useState } from 'react';
import type { ComposeController, FreeTempoState } from '../../compose/ComposeController';
import { t } from '../../i18n';
import { Btn } from './common';

export function FreeTempoBar({ ctl, state }: { ctl: ComposeController; state: FreeTempoState }) {
  const [text, setText] = useState(String(Math.round(state.bpm)));
  useEffect(() => setText(String(Math.round(state.bpm))), [state.bpm]);
  const bpm = Number(text);
  const valid = Number.isFinite(bpm) && bpm >= 20 && bpm <= 300;
  return (
    <div className="cmp-banner free" role="status">
      <span>
        {t('Thu tự do: nhịp độ đoán được {b} BPM', { b: Math.round(state.bpm) })}
        {state.setsTempo && ` · ${t('đã đặt làm nhịp độ của bài')}`}
      </span>
      <span className="cmp-free-actions">
        <Btn title={t('Nốt đang dài gấp đôi thực tế → đọc lại ở nhịp bằng một nửa')} onClick={() => ctl.refitFreeRecording(state.bpm / 2)}>
          ÷2
        </Btn>
        <Btn title={t('Nốt đang ngắn bằng một nửa thực tế → đọc lại ở nhịp gấp đôi')} onClick={() => ctl.refitFreeRecording(state.bpm * 2)}>
          ×2
        </Btn>
        <input
          type="number"
          min={20}
          max={300}
          value={text}
          aria-label={t('Nhịp độ (BPM)')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && valid) ctl.refitFreeRecording(bpm);
          }}
        />
        <Btn disabled={!valid || Math.round(bpm) === Math.round(state.bpm)} onClick={() => ctl.refitFreeRecording(bpm)}>
          {t('Áp dụng')}
        </Btn>
      </span>
    </div>
  );
}
