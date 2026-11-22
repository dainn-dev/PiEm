// Nút của phần đồng bộ trên thanh công cụ Sáng tác (slot `extraActions`): trạng thái đồng bộ của bài đang mở (chỉ khi
// đã đăng nhập; bấm = đồng bộ ngay) và nút Chia sẻ (mở ShareDialog — App dựng hộp thoại ở gốc màn hình).
import { useSession } from '../../account/session';
import { getComposeSync, pieceSyncLabel, syncStateLabel, usePieceSyncStatus, useSyncState } from '../../compose/sync';
import { t } from '../../i18n';
import { Btn } from './common';

export interface SyncActionsProps {
  /** Id bài đang mở (null = chưa có bài). */
  pieceId: string | null;
  /** Bài chỉ-xem (link chia sẻ): không có trạng thái đồng bộ / nút Chia sẻ. */
  readOnly?: boolean;
  /** Điện thoại: chỉ biểu tượng. */
  compact?: boolean;
  onShare: () => void;
}

export function SyncActions({ pieceId, readOnly, compact, onShare }: SyncActionsProps) {
  const session = useSession();
  const state = useSyncState();
  const status = usePieceSyncStatus(pieceId);
  if (readOnly) return null;
  const signedIn = session.status === 'signedIn';
  const busy = state.status === 'syncing';
  const label = busy ? t('Đang đồng bộ…') : pieceSyncLabel(status);
  return (
    <>
      {signedIn && pieceId && (
        <Btn
          className={`tiny cmp-sync-btn ${busy ? 'syncing' : status}`}
          title={`${label} — ${syncStateLabel(state)} ${t('(bấm để đồng bộ ngay)')}`}
          ariaLabel={label}
          onClick={() => void getComposeSync()?.syncNow()}
        >
          <span className="cmp-sync-dot" aria-hidden />
          {!compact && <span className="lbl">{label}</span>}
        </Btn>
      )}
      <Btn title={t('Chia sẻ: tạo link chỉ-xem, mời người cùng sửa')} onClick={onShare}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <circle cx="18" cy="5" r="2.6" />
          <circle cx="6" cy="12" r="2.6" />
          <circle cx="18" cy="19" r="2.6" />
          <path d="M8.3 10.8l7.4-4.4M8.3 13.2l7.4 4.4" />
        </svg>
        {!compact && <span className="lbl">{t('Chia sẻ')}</span>}
      </Btn>
    </>
  );
}
