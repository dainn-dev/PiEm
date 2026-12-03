import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { passed, pathSteps } from '../learn/path';
import { dayKey } from '../learn/session';
import type { Trainer } from '../learn/Trainer';
import { saveFile } from '../platform/saveFile';

type Pending = { kind: 'import'; text: string } | { kind: 'reset' } | null;

/** Cài đặt → Tiến độ học: xuất / nhập JSON để chuyển máy, xoá tiến độ. Xác nhận ngay trong bảng (WebView Android không có confirm()). */
export function ProgressSettings({ trainer }: { trainer: Trainer }) {
  const [, setTick] = useState(0);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => trainer.onChange(() => setTick((n) => n + 1)), [trainer]);

  const best = (id: string) => trainer.best(id);
  const done = pathSteps().filter((id) => passed(best, id)).length;
  const today = trainer.today();

  const download = async () => {
    const blob = new Blob([trainer.exportProgress()], { type: 'application/json' });
    const name = `piem-tien-do-${dayKey()}.json`;
    try {
      const res = await saveFile(blob, name);
      if (res === 'downloads') setMsg({ text: t('Đã lưu {name} vào thư mục Tải xuống', { name }), ok: true });
      else if (res === 'browser') setMsg({ text: t('Đã tạo file tiến độ.'), ok: true });
    } catch {
      setMsg({ text: t('Không lưu được tệp'), ok: false });
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(trainer.exportProgress());
      setMsg({ text: t('Đã sao chép mã tiến độ — dán vào máy kia ở mục này.'), ok: true });
    } catch {
      setPaste(trainer.exportProgress());
      setMsg({ text: t('Không sao chép tự động được — hãy chép đoạn mã bên dưới.'), ok: false });
    }
  };

  const ask = (text: string) => {
    try {
      const o = JSON.parse(text) as { app?: string; kind?: string };
      if (o.app === 'piem' && o.kind === 'learn-progress') {
        setPending({ kind: 'import', text });
        setMsg(null);
        return;
      }
    } catch {
      // rơi xuống báo lỗi
    }
    setMsg({ text: t('Đây không phải file tiến độ của PiEm.'), ok: false });
  };

  const confirm = () => {
    if (pending?.kind === 'import') {
      const ok = trainer.importProgress(pending.text);
      setMsg(ok ? { text: t('Đã nhập tiến độ.'), ok: true } : { text: t('Đây không phải file tiến độ của PiEm.'), ok: false });
      if (ok) setPaste(null);
    } else if (pending?.kind === 'reset') {
      trainer.resetProgress();
      setMsg({ text: t('Đã xoá tiến độ học.'), ok: true });
    }
    setPending(null);
  };

  return (
    <div className="progress-settings">
      <p className="settings-note">
        {t('Đã qua {a}/{b} bài · chuỗi {d} ngày · hôm nay {m} phút', { a: done, b: pathSteps().length, d: today.streak, m: Math.floor(today.ms / 60000) })}
      </p>
      <div className="progress-actions">
        <button type="button" className="btn" onClick={() => void download()}>
          {t('Xuất file')}
        </button>
        <button type="button" className="btn" onClick={() => void copy()}>
          {t('Sao chép mã')}
        </button>
        <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
          {t('Nhập từ file')}
        </button>
        <button type="button" className="btn" onClick={() => setPaste((p) => (p === null ? '' : null))}>
          {t('Dán mã')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (f) void f.text().then(ask);
          }}
        />
      </div>
      {paste !== null && (
        <div className="progress-paste">
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={4} placeholder={t('Dán mã tiến độ vào đây')} spellCheck={false} />
          <button type="button" className="btn" disabled={!paste.trim()} onClick={() => ask(paste)}>
            {t('Nhập mã này')}
          </button>
        </div>
      )}
      {pending && (
        <div className="progress-confirm" role="alertdialog">
          <span>{pending.kind === 'import' ? t('Thay toàn bộ tiến độ trên máy này bằng bản vừa chọn?') : t('Xoá hết sao, kỷ lục, chuỗi ngày và thống kê? Không hoàn tác được.')}</span>
          <button type="button" className="btn active" onClick={confirm}>
            {pending.kind === 'import' ? t('Thay') : t('Xoá')}
          </button>
          <button type="button" className="btn" onClick={() => setPending(null)}>
            {t('Huỷ')}
          </button>
        </div>
      )}
      {msg && <p className={`progress-msg${msg.ok ? ' ok' : ' bad'}`}>{msg.text}</p>}
      <button type="button" className="btn tiny progress-reset" onClick={() => setPending({ kind: 'reset' })}>
        {t('Xoá tiến độ học')}
      </button>
    </div>
  );
}
