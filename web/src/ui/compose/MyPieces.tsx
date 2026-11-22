// Bài của tôi: danh sách bài sáng tác trên máy (tìm, mới, mở, đổi tên, nhân bản, xoá → thùng rác 30 ngày, khôi phục),
// nhập .piem / MIDI / MusicXML thành bài mới, và "Sửa bài đang mở" (bài MIDI / MusicXML đang luyện ở chế độ thường).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComposeController, ComposeSnapshot } from '../../compose/ComposeController';
import type { PieceMeta } from '../../compose/storage';
import { locale, t } from '../../i18n';
import { Btn, Modal } from './common';

const IMPORT_ACCEPT = '.piem,.mid,.midi,.musicxml,.xml,.mxl';

interface MyPiecesProps {
  ctl: ComposeController;
  snap: ComposeSnapshot;
  onClose: () => void;
  onError: (msg: string) => void;
  /** Bài đang mở ở chế độ thường (MIDI / MusicXML) → nút "Sửa bài đang mở". */
  editCurrent?: { name: string; run: () => Promise<void> } | null;
}

const fmtDate = (ms: number) =>
  new Date(ms).toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function MyPieces({ ctl, snap, onClose, onError, editCurrent }: MyPiecesProps) {
  const [tab, setTab] = useState<'pieces' | 'trash'>('pieces');
  const [list, setList] = useState<PieceMeta[] | null>(null);
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const currentId = snap.composition?.id;

  const refresh = useCallback(async () => {
    await ctl.init();
    await ctl.flush();
    const store = ctl.store;
    if (!store) return;
    setList(await store.list(tab === 'trash' ? { deletedOnly: true } : {}));
  }, [ctl, tab]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      void refresh();
    }
  };

  const q = query.trim().toLowerCase();
  const shown = (list ?? []).filter((m) => !q || m.title.toLowerCase().includes(q));
  const store = ctl.store;

  return (
    <Modal title={t('Bài của tôi')} onClose={onClose} wide className="cmp-pieces">
      <div className="cmp-pieces-bar">
        <div className="seg cmp-seg" role="tablist">
          <button type="button" role="tab" className={`seg-btn${tab === 'pieces' ? ' active' : ''}`} aria-selected={tab === 'pieces'} onClick={() => setTab('pieces')}>
            {t('Bài')}
          </button>
          <button type="button" role="tab" className={`seg-btn${tab === 'trash' ? ' active' : ''}`} aria-selected={tab === 'trash'} onClick={() => setTab('trash')}>
            {t('Thùng rác')}
          </button>
        </div>
        <input className="cmp-search" type="search" placeholder={t('Tìm bài…')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('Tìm bài')} />
        {tab === 'pieces' && (
          <>
            <Btn className="primary" onClick={() => (ctl.newPiece(), onClose())}>
              + {t('Bản nhạc mới')}
            </Btn>
            <Btn title={t('Nhập .piem, MIDI hoặc MusicXML thành bài mới')} onClick={() => fileRef.current?.click()} disabled={busy}>
              {t('Nhập tệp…')}
            </Btn>
            {editCurrent && (
              <Btn
                title={t('Mở "{name}" (bài đang luyện) thành bài sáng tác để sửa')}
                disabled={busy}
                onClick={() => void act(async () => (await editCurrent.run(), onClose()))}
              >
                {t('Sửa bài đang mở')}
              </Btn>
            )}
          </>
        )}
        <input
          ref={fileRef}
          type="file"
          accept={IMPORT_ACCEPT}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void act(async () => (await ctl.importBytes(new Uint8Array(await file.arrayBuffer()), file.name), onClose()));
          }}
        />
      </div>
      {store && !store.persistent && <p className="cmp-warn">{store.error ?? t('Bài chỉ được giữ tới khi đóng trang')}</p>}
      {tab === 'trash' && <p className="cmp-note">{t('Bài trong thùng rác tự xoá hẳn sau 30 ngày.')}</p>}
      {list === null ? (
        <p className="cmp-note">{t('Đang tải…')}</p>
      ) : shown.length === 0 ? (
        <p className="cmp-note">{tab === 'trash' ? t('Thùng rác trống.') : q ? t('Không có bài nào khớp.') : t('Chưa có bài nào.')}</p>
      ) : (
        <ul className="cmp-list cmp-pieces-list">
          {shown.map((m) => (
            <li key={m.id} className={`cmp-list-row${m.id === currentId ? ' current' : ''}`} data-piece-id={m.id}>
              {renaming?.id === m.id ? (
                <input
                  className="cmp-list-main"
                  value={renaming.title}
                  autoFocus
                  maxLength={120}
                  onChange={(e) => setRenaming({ id: m.id, title: e.target.value })}
                  onBlur={() => {
                    const r = renaming;
                    setRenaming(null);
                    if (r.title.trim() && r.title.trim() !== m.title) void act(() => ctl.renamePiece(m.id, r.title));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setRenaming(null);
                    }
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="link-btn cmp-list-main"
                  disabled={tab === 'trash'}
                  onClick={() => void act(async () => (await ctl.openPiece(m.id)) && onClose())}
                  title={tab === 'trash' ? undefined : t('Mở bài')}
                >
                  {m.title || t('(không tên)')}
                  {m.id === currentId && <span className="cmp-badge">{t('đang mở')}</span>}
                </button>
              )}
              <span className="cmp-list-sub">
                {tab === 'trash' && m.deletedAt
                  ? t('Xoá lúc {d}', { d: fmtDate(m.deletedAt) })
                  : t('{d} · {n} nốt · {p} bè', { d: fmtDate(m.modified), n: m.noteCount, p: m.partCount })}
                {m.syncState && m.syncState !== 'local' && (
                  <span className={`cmp-sync ${m.syncState}`}>
                    {m.syncState === 'synced' ? t('đã đồng bộ') : m.syncState === 'pending' ? t('chờ đồng bộ') : t('xung đột')}
                  </span>
                )}
              </span>
              {tab === 'pieces' ? (
                <>
                  <Btn className="tiny" onClick={() => setRenaming({ id: m.id, title: m.title })}>
                    {t('Đổi tên')}
                  </Btn>
                  <Btn className="tiny" onClick={() => void act(() => ctl.duplicatePiece(m.id))}>
                    {t('Nhân bản')}
                  </Btn>
                  <Btn className="tiny danger" onClick={() => void act(() => ctl.deletePiece(m.id))} title={t('Chuyển vào thùng rác')}>
                    {t('Xoá')}
                  </Btn>
                </>
              ) : (
                <>
                  <Btn className="tiny" onClick={() => void act(() => ctl.restorePiece(m.id))}>
                    {t('Khôi phục')}
                  </Btn>
                  <Btn
                    className="tiny danger"
                    onClick={() => {
                      if (window.confirm(t('Xoá hẳn "{t}"? Không khôi phục được nữa.', { t: m.title }))) void act(() => store!.purge(m.id));
                    }}
                  >
                    {t('Xoá hẳn')}
                  </Btn>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
