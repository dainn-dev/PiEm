// Trang xem nhẹ cho link chia sẻ /s/<mã> trên web: tên bài, tác giả, tải tệp nếu chủ bài cho phép, mở bằng app.
// Không dựng đàn 3D trên web; module xuất MIDI / MusicXML (WASM) chỉ được nạp khi bấm tải.
import { useEffect, useState } from 'react';
import { getShared, isApiError, submitReport, type SharedPiece } from '../../account/api';
import type { Composition } from '../../compose/types';
import { t, type MsgKey } from '../../i18n';
import { IconSongs } from '../../ui/library/icons';
import { Link } from '../router';
import { PrimaryDownload } from '../parts';

const REASONS: MsgKey[] = ['Vi phạm bản quyền', 'Nội dung phản cảm', 'Spam / Quảng cáo', 'Khác'];

function save(blob: Blob, name: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/** "2 bè · ♩ = 96" (dữ liệu thô từ máy chủ, có thể thiếu trường ở bản cũ). */
function summary(c: Partial<Composition>): string[] {
  const out: string[] = [];
  if (Array.isArray(c.parts) && c.parts.length) out.push(t('{n} bè', { n: c.parts.length }));
  const bpm = Array.isArray(c.tempos) ? c.tempos[0]?.bpm : undefined;
  if (typeof bpm === 'number') out.push(`♩ = ${Math.round(bpm)}`);
  return out;
}

export function SharePage({ code }: { code: string }) {
  const [piece, setPiece] = useState<SharedPiece | null>(null);
  const [error, setError] = useState<{ gone: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<MsgKey>('Vi phạm bản quyền');
  const [details, setDetails] = useState('');

  useEffect(() => {
    const ctl = new AbortController();
    setPiece(null);
    setError(null);
    getShared(code, { signal: ctl.signal })
      .then(setPiece)
      .catch((e: unknown) => {
        if (ctl.signal.aborted) return;
        const gone = isApiError(e) && e.status === 404;
        setError({ gone, text: gone ? t('Link không còn: bài đã bị xoá hoặc chủ bài đã tắt link.') : e instanceof Error ? e.message : String(e) });
      });
    return () => ctl.abort();
  }, [code]);

  const download = async (kind: 'piem' | 'mid' | 'xml') => {
    if (!piece) return;
    setBusy(true);
    setMsg(null);
    try {
      const { normalizeComposition } = await import('../../compose/model');
      const comp = normalizeComposition(piece.data);
      const { exportPiem, piemFileName } = await import('../../compose/storage');
      const base = piemFileName(comp).replace(/\.piem$/, '');
      if (kind === 'piem') save(await exportPiem(comp), piemFileName(comp));
      else {
        const core = await import('../../core/compose');
        if (kind === 'mid') save(new Blob([(await core.compositionToMidi(comp)) as BlobPart], { type: 'audio/midi' }), base + '.mid');
        else save(new Blob([await core.compositionToMusicXml(comp)], { type: 'application/vnd.recordare.musicxml+xml' }), base + '.musicxml');
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const report = async () => {
    setBusy(true);
    try {
      const res = await submitReport(code, reason, details.trim() || undefined);
      setMsg({ ok: true, text: res.message });
      setReporting(false);
      setDetails('');
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : t('Lỗi khi gửi báo cáo') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="lp-section lp-share">
      <div className="lp-wrap lp-narrow">
        {error ? (
          <div className="lp-card lp-center">
            <h1 className="lp-h2">{error.gone ? t('Bài không còn') : t('Không mở được bài')}</h1>
            <p className="lp-muted">{error.text}</p>
            <Link to="/" className="lp-btn lp-btn-outline">
              {t('Về trang chủ')}
            </Link>
          </div>
        ) : !piece ? (
          <p className="lp-center lp-muted">{t('Đang tải bài…')}</p>
        ) : (
          <div className="lp-card lp-share-card">
            <div className="lp-share-head">
              <span className="lp-share-cover" aria-hidden>
                <IconSongs size={34} />
              </span>
              <div>
                <p className="lp-eyebrow">{t('Bài được chia sẻ')}</p>
                <h1 className="lp-h2">{piece.title || t('Bài không tên')}</h1>
                <p className="lp-muted">{[piece.composer, ...summary(piece.data)].filter(Boolean).join(' · ')}</p>
              </div>
            </div>
            <p>{t('Mở bài này trong app PiEm để nghe, xem trên đàn 3D và luyện theo. Trên web chỉ xem thông tin và tải tệp.')}</p>
            <div className="lp-actions">
              <PrimaryDownload />
              <Link to="/account" className="lp-btn lp-btn-ghost lp-btn-lg">
                {t('Đăng nhập')}
              </Link>
            </div>
            {piece.allowDownload ? (
              <div className="lp-share-dl">
                <span className="lp-muted lp-small">{t('Tải tệp')}:</span>
                <button type="button" className="lp-chip-btn" disabled={busy} onClick={() => void download('mid')}>
                  MIDI
                </button>
                <button type="button" className="lp-chip-btn" disabled={busy} onClick={() => void download('xml')}>
                  MusicXML
                </button>
                <button type="button" className="lp-chip-btn" disabled={busy} onClick={() => void download('piem')}>
                  .piem
                </button>
              </div>
            ) : (
              <p className="lp-muted lp-small">{t('Chủ bài không cho tải tệp.')}</p>
            )}
            {msg && <p className={`lp-msg ${msg.ok ? 'ok' : 'bad'}`}>{msg.text}</p>}
            <div className="lp-share-report">
              {reporting ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void report();
                  }}
                >
                  <select className="lp-input" value={reason} onChange={(e) => setReason(e.target.value as MsgKey)}>
                    {REASONS.map((r) => (
                      <option key={r} value={r}>
                        {t(r)}
                      </option>
                    ))}
                  </select>
                  <textarea className="lp-input" rows={3} value={details} onChange={(e) => setDetails(e.target.value)} placeholder={t('Chi tiết (không bắt buộc)')} />
                  <div className="lp-actions">
                    <button type="submit" className="lp-btn lp-btn-outline" disabled={busy}>
                      {t('Gửi báo cáo')}
                    </button>
                    <button type="button" className="lp-btn lp-btn-ghost" onClick={() => setReporting(false)}>
                      {t('Huỷ')}
                    </button>
                  </div>
                </form>
              ) : (
                <button type="button" className="lp-link-btn" onClick={() => setReporting(true)}>
                  {t('Báo cáo vi phạm')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
