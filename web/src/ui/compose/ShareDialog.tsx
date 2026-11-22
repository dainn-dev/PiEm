// Hộp thoại Chia sẻ (E7): tạo link chỉ xem (bản chụp / luôn bản mới nhất, cho tải tệp hay không), sao chép, tắt link;
// mời sửa chung theo email. Cần đăng nhập và bài đã có trên máy chủ — chưa có thì đẩy lên trước (sync.ensureUploaded).

import { useCallback, useEffect, useState } from 'react';
import {
  addCollaborator,
  createShare,
  deleteShare,
  isApiError,
  listCollaborators,
  listShares,
  removeCollaborator,
  type Collaborator,
  type ShareInfo,
  type ShareMode,
} from '../../account/api';
import { useSession } from '../../account/session';
import { getComposeSync, startComposeSync, type ComposeSync } from '../../compose/sync';
import type { Composition } from '../../compose/types';
import { t } from '../../i18n';
import { upgradeFromError } from '../../license/upgrade';
import { accountErrorText, fieldStyle, SignInForm } from '../AccountPanel';
import { Toggle } from '../MidiPanel';
import { Segmented } from '../Segmented';

export interface ShareDialogProps {
  /** Bài cần chia sẻ (chỉ dùng id + tên; bản lưu trên máy được đẩy lên trước). */
  composition: Pick<Composition, 'id' | 'title'>;
  onClose: () => void;
  /** Lớp đồng bộ (mặc định bản dùng chung startComposeSync()). */
  sync?: ComposeSync | null;
}

type Msg = { text: string; ok: boolean } | null;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const listStyle = { display: 'flex', flexDirection: 'column', gap: 6, margin: 0, padding: 0, listStyle: 'none' } as const;
const itemStyle = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 13 } as const;
const linkStyle = {
  flex: '1 1 180px',
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontFamily: 'ui-monospace, monospace',
  fontSize: 12,
} as const;

export function ShareDialog({ composition, onClose, sync }: ShareDialogProps) {
  const session = useSession();
  const signedIn = session.status === 'signedIn';
  const [phase, setPhase] = useState<'upload' | 'ready' | 'error'>('upload');
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [shares, setShares] = useState<ShareInfo[]>([]);
  const [owner, setOwner] = useState<string | null>(null);
  const [collabs, setCollabs] = useState<Collaborator[]>([]);
  const [isOwner, setIsOwner] = useState(true);
  const [mode, setMode] = useState<ShareMode>('live');
  const [allowDownload, setAllowDownload] = useState(true);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const id = composition.id;

  const load = useCallback(async () => {
    setPhase('upload');
    setUploadErr(null);
    try {
      const s = sync ?? getComposeSync() ?? startComposeSync();
      await s.ensureUploaded(id);
      try {
        const [sh, cl] = await Promise.all([listShares(id), listCollaborators(id)]);
        setShares(sh);
        setOwner(cl.owner);
        setCollabs(cl.collaborators);
        setIsOwner(true);
      } catch (e) {
        // Người được mời sửa: không quản lý link / lời mời được (403).
        if (isApiError(e) && e.status === 403) setIsOwner(false);
        else throw e;
      }
      setPhase('ready');
    } catch (e) {
      setUploadErr(accountErrorText(e));
      setPhase('error');
    }
  }, [id, sync]);

  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, load]);

  // Esc đóng.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      // Máy chủ báo cần Pro (gói hết hạn giữa chừng) → bảng nâng cấp, nâng cấp xong làm lại.
      if (!upgradeFromError(e, () => void run(fn))) setMsg({ text: accountErrorText(e), ok: false });
    } finally {
      setBusy(false);
    }
  };

  const makeLink = () =>
    run(async () => {
      // Bản chụp lấy bản trên máy chủ lúc này → đẩy bản mới nhất lên trước.
      await (sync ?? getComposeSync() ?? startComposeSync()).ensureUploaded(id);
      const s = await createShare(id, mode, allowDownload);
      setShares((list) => [s, ...list]);
      const ok = await copyText(s.url);
      setMsg({ text: ok ? t('Đã tạo link và sao chép vào bộ nhớ tạm.') : t('Đã tạo link.'), ok: true });
    });

  const copyLink = async (s: ShareInfo) => {
    const ok = await copyText(s.url);
    setMsg(ok ? { text: t('Đã sao chép link.'), ok: true } : { text: t('Không sao chép tự động được — hãy chép link bằng tay.'), ok: false });
  };

  const disable = (s: ShareInfo) =>
    run(async () => {
      await deleteShare(s.code);
      setShares((list) => list.filter((x) => x.code !== s.code));
      setMsg({ text: t('Đã tắt link — người mở link sẽ thấy "không còn".'), ok: true });
    });

  const invite = () =>
    run(async () => {
      const e = email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error(t('Email không hợp lệ'));
      const c = await addCollaborator(id, e);
      setCollabs((list) => [...list.filter((x) => x.email !== c.email), c]);
      setEmail('');
      setMsg({ text: t('Đã mời {email} sửa bài. Người đó đăng nhập bằng email này sẽ thấy bài trong "Bài của tôi".', { email: c.email }), ok: true });
    });

  const uninvite = (c: Collaborator) =>
    run(async () => {
      await removeCollaborator(id, c.email);
      setCollabs((list) => list.filter((x) => x.email !== c.email));
    });

  return (
    <div className="modal-backdrop" data-compose-dialog="" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t('Chia sẻ bài')} style={{ width: 'min(520px, calc(100% - 32px))', maxHeight: 'calc(100% - 32px)', overflowY: 'auto' }}>
        <div>
          <div className="modal-title">{t('Chia sẻ bài')}</div>
          <div className="modal-sub">{composition.title || t('Bài không tên')}</div>
        </div>

        {!signedIn ? (
          <>
            <p className="settings-note">{t('Cần đăng nhập để chia sẻ bài bằng link hoặc mời người khác sửa.')}</p>
            <SignInForm compact />
          </>
        ) : phase === 'upload' ? (
          <p className="settings-note">{t('Đang đưa bài lên máy chủ…')}</p>
        ) : phase === 'error' ? (
          <>
            <p className="progress-msg bad">{t('Chưa đưa được bài lên máy chủ: {e}', { e: uploadErr ?? '' })}</p>
            <div className="modal-actions" style={{ justifyContent: 'flex-start' }}>
              <button type="button" className="btn" onClick={() => void load()}>
                {t('Thử lại')}
              </button>
            </div>
          </>
        ) : !isOwner ? (
          <p className="settings-note">{t('Bạn được mời sửa bài này — chỉ chủ bài mới tạo link chia sẻ và mời thêm người.')}</p>
        ) : (
          <>
            <section className="progress-settings">
              <h3 style={{ margin: 0, fontSize: 13 }}>{t('Link chỉ xem')}</h3>
              <p className="settings-note">{t('Ai có link đều mở được (không cần tài khoản): xem, nghe, luyện tập. Bài không hiện ở đâu khác.')}</p>
              <Segmented
                label={t('Link trỏ tới')}
                options={[
                  { value: 'live', label: t('Bản mới nhất'), title: t('Người xem luôn thấy bản bạn sửa gần nhất') },
                  { value: 'snapshot', label: t('Bản chụp'), title: t('Người xem thấy bài như lúc tạo link') },
                ]}
                value={mode}
                onSelect={setMode}
              />
              <Toggle checked={allowDownload} onChange={setAllowDownload} label={t('Cho tải tệp')} hint={t('Người xem tải được tệp .piem / MIDI / MusicXML')} />
              <div className="progress-actions">
                <button type="button" className="btn active" disabled={busy} onClick={() => void makeLink()}>
                  {t('Tạo link')}
                </button>
              </div>
              {shares.length > 0 && (
                <ul style={listStyle}>
                  {shares.map((s) => (
                    <li key={s.code} style={itemStyle}>
                      <span style={linkStyle} title={s.url}>
                        {s.url}
                      </span>
                      <span className="settings-note" style={{ margin: 0 }}>
                        {s.mode === 'live' ? t('Bản mới nhất') : t('Bản chụp')}
                        {s.allowDownload ? ` · ${t('Cho tải tệp')}` : ''}
                      </span>
                      <button type="button" className="btn tiny" onClick={() => void copyLink(s)}>
                        {t('Sao chép')}
                      </button>
                      <button type="button" className="btn tiny" disabled={busy} onClick={() => void disable(s)}>
                        {t('Tắt link')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="progress-settings">
              <h3 style={{ margin: 0, fontSize: 13 }}>{t('Mời sửa chung')}</h3>
              <p className="settings-note">{t('Người được mời sửa trên máy của họ; thay đổi được gộp khi đồng bộ (không sửa cùng lúc theo thời gian thực).')}</p>
              <form
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void invite();
                }}
              >
                <input
                  type="email"
                  inputMode="email"
                  placeholder={t('Email người được mời')}
                  aria-label={t('Email người được mời')}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  style={fieldStyle}
                  disabled={busy}
                />
                <button type="submit" className="btn" disabled={busy || !email.trim()}>
                  {t('Mời')}
                </button>
              </form>
              {owner && <p className="settings-note" style={{ margin: 0 }}>{t('Chủ bài: {email}', { email: owner })}</p>}
              {collabs.length > 0 && (
                <ul style={listStyle}>
                  {collabs.map((c) => (
                    <li key={c.email} style={itemStyle}>
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.email}</span>
                      <button type="button" className="btn tiny" disabled={busy} onClick={() => void uninvite(c)}>
                        {t('Bỏ mời')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        {msg && <p className={`progress-msg${msg.ok ? ' ok' : ' bad'}`}>{msg.text}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            {t('Đóng')}
          </button>
        </div>
      </div>
    </div>
  );
}
