// Hộp thư thông báo (chuông 🔔 ở thanh bên / thanh trên của thư viện): danh sách tin từ notify/store.ts. Bấm một tin →
// đánh dấu đã đọc và mở rộng nội dung; nút hành động (mở bài học, nâng cấp, mở link…) do Library thực hiện.
import { useEffect, useState } from 'react';
import type { InboxItem, NotificationAction } from '../account/api';
import { getLang, t, type MsgKey } from '../i18n';
import { loadMoreInbox, markAllRead, markRead, refreshInbox, removeAll, removeItem, useInbox } from '../notify/store';
import { IconBell, IconClose, IconTrash } from './library/icons';

const KIND_LABEL: Record<string, MsgKey> = {
  news: 'Tin tức',
  update: 'Cập nhật',
  maintenance: 'Bảo trì',
  promo: 'Khuyến mãi',
};

/** Nhãn nhóm của tin cá nhân theo tiền tố loại (xem apps/server/src/account/events.rs). */
const KIND_PREFIX: [string, MsgKey][] = [
  ['class_', 'Lớp học'],
  ['plan_', 'Tài khoản'],
  ['payment', 'Tài khoản'],
  ['security_', 'Bảo mật'],
  ['streak_', 'Luyện tập'],
  ['compose_', 'Sáng tác'],
  ['share_', 'Sáng tác'],
];

function kindLabel(kind: string): string {
  const k = KIND_LABEL[kind] ?? KIND_PREFIX.find(([p]) => kind.startsWith(p))?.[1];
  return k ? t(k) : t('Thông báo');
}

const ACTION_LABEL: Record<NotificationAction['kind'], MsgKey> = {
  url: 'Mở link',
  upgrade: 'Xem gói Pro',
  course: 'Mở khoá học',
  lesson: 'Mở bài học',
  song: 'Mở bài hát',
  class: 'Mở lớp học',
  classes: 'Mở Lớp học',
  settings: 'Mở Cài đặt',
};

/** "5 phút trước", "hôm qua"… theo ngôn ngữ của app. */
function ago(ms: number): string {
  const rtf = new Intl.RelativeTimeFormat(getLang() === 'en' ? 'en' : 'vi', { numeric: 'auto' });
  const s = Math.round((ms - Date.now()) / 1000);
  const abs = Math.abs(s);
  if (abs < 60) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(s / 3600), 'hour');
  if (abs < 7 * 86_400) return rtf.format(Math.round(s / 86_400), 'day');
  return new Date(ms).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'vi-VN');
}

export interface InboxPanelProps {
  onClose: () => void;
  onAction: (action: NotificationAction) => void;
  onSignIn: () => void;
}

export function InboxPanel({ onClose, onAction, onSignIn }: InboxPanelProps) {
  const inbox = useInbox();
  const [open, setOpen] = useState<string | null>(null);
  /** Bấm thùng rác một lần → hỏi lại ngay trên nút (bấm lần nữa mới xoá hết), tự về sau vài giây. */
  const [confirmAll, setConfirmAll] = useState(false);
  useEffect(() => {
    if (!confirmAll) return;
    const timer = window.setTimeout(() => setConfirmAll(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmAll]);

  // Mở hộp thư → lấy tin mới nhất.
  useEffect(() => {
    void refreshInbox();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggle = (item: InboxItem) => {
    setOpen((cur) => (cur === item.id ? null : item.id));
    void markRead(item.id);
  };

  let body;
  if (inbox.status === 'signedOut') {
    body = (
      <div className="lib-inbox-empty">
        <IconBell size={28} />
        <p>{t('Đăng nhập để nhận thông báo từ PiEm và lớp học của bạn.')}</p>
        <button type="button" className="lib-btn primary" onClick={onSignIn}>
          {t('Đăng nhập')}
        </button>
      </div>
    );
  } else if (inbox.status === 'loading') {
    body = <p className="lib-inbox-empty">{t('Đang tải…')}</p>;
  } else if (inbox.items.length === 0) {
    body = (
      <div className="lib-inbox-empty">
        <IconBell size={28} />
        <p>{inbox.error ?? t('Chưa có thông báo nào.')}</p>
        {inbox.error && (
          <button type="button" className="lib-btn small" onClick={() => void refreshInbox()}>
            {t('Thử lại')}
          </button>
        )}
      </div>
    );
  } else {
    body = (
      <>
        {inbox.error && <p className="lib-inbox-error">{inbox.error}</p>}
        <ul className="lib-inbox-list">
          {inbox.items.map((item) => {
            const expanded = open === item.id;
            return (
              <li key={item.id} className={`lib-inbox-item${item.read ? '' : ' unread'}${expanded ? ' open' : ''}`}>
                <button type="button" className="lib-inbox-main" onClick={() => toggle(item)} aria-expanded={expanded}>
                  {!item.read && <i className="lib-inbox-dot" aria-label={t('Chưa đọc')} />}
                  <span className="lib-inbox-meta">
                    {kindLabel(item.kind)} · {ago(item.created)}
                  </span>
                  <b className="lib-inbox-title">{item.title}</b>
                  {item.imageUrl && expanded && <img className="lib-inbox-img" src={item.imageUrl} alt="" loading="lazy" />}
                  <span className="lib-inbox-body">{item.body}</span>
                </button>
                {expanded && item.action && (
                  <div className="lib-inbox-actions">
                    <button
                      type="button"
                      className="lib-btn small primary"
                      onClick={() => {
                        onAction(item.action!);
                        onClose();
                      }}
                    >
                      {t(ACTION_LABEL[item.action.kind])}
                    </button>
                  </div>
                )}
                <button type="button" className="lib-inbox-hide" onClick={() => void removeItem(item.id)} aria-label={t('Ẩn thông báo')} title={t('Ẩn thông báo')}>
                  <IconClose size={14} />
                </button>
              </li>
            );
          })}
        </ul>
        {inbox.more && (
          <button type="button" className="lib-btn small lib-inbox-more" disabled={inbox.loadingMore} onClick={() => void loadMoreInbox()}>
            {inbox.loadingMore ? t('Đang tải…') : t('Xem thông báo cũ hơn')}
          </button>
        )}
      </>
    );
  }

  return (
    <div className="lib-inbox-back" onPointerDown={onClose}>
      <aside className="lib-inbox" role="dialog" aria-label={t('Thông báo')} onPointerDown={(e) => e.stopPropagation()}>
        <header className="lib-inbox-head">
          <h2>{t('Thông báo')}</h2>
          {inbox.unread > 0 && (
            <button type="button" className="lib-link" onClick={() => void markAllRead()}>
              {t('Đánh dấu đã đọc hết')}
            </button>
          )}
          {inbox.status === 'idle' && inbox.items.length > 0 && (
            <button
              type="button"
              className={`lib-inbox-clear${confirmAll ? ' confirm' : ''}`}
              title={confirmAll ? t('Bấm lần nữa để xoá toàn bộ thông báo') : t('Xoá toàn bộ thông báo')}
              aria-label={confirmAll ? t('Bấm lần nữa để xoá toàn bộ thông báo') : t('Xoá toàn bộ thông báo')}
              onClick={() => {
                if (!confirmAll) return setConfirmAll(true);
                setConfirmAll(false);
                void removeAll();
              }}
            >
              <IconTrash size={16} />
              {confirmAll && <span>{t('Xoá hết?')}</span>}
            </button>
          )}
          <button type="button" className="lib-inbox-close" onClick={onClose} aria-label={t('Đóng')}>
            <IconClose size={18} />
          </button>
        </header>
        <div className="lib-inbox-scroll">{body}</div>
      </aside>
    </div>
  );
}

/** Số trên chuông (ẩn khi 0). */
export function UnreadBadge({ n }: { n: number }) {
  if (n <= 0) return null;
  return <i className="lib-unread">{n > 99 ? '99+' : n}</i>;
}
