// Bảng "Trong lớp" khi dạy trực tiếp: người trong lớp, giơ tay, xin / duyệt chia sẻ phím đàn, chat.
// - Học trò: nút ✋ giơ / hạ tay (cả lớp thấy), nút chia sẻ phím đàn (xin → giáo viên duyệt → đàn của mình phát cho cả lớp).
// - Giáo viên: thấy ai giơ tay (bấm ✋ để hạ giúp), ai xin chia sẻ (Đồng ý / Từ chối), dừng chia sẻ.
// - Chat: chỉ trong phiên (máy chủ không lưu, rời lớp là mất).
// Không chiếm chỗ của đàn: bình thường chỉ là nút nhỏ góc phải (số người, tay đang giơ, xin chia sẻ, tin chưa đọc); bấm để
// mở bảng nổi gọn đè lên đàn xem tạm, bấm ra ngoài / Esc là đóng. Đang đóng mà có tin mới / người giơ tay / xin chia sẻ
// → bong bóng ngắn cạnh nút vài giây.

import { useEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { isAndroid } from '../platform';
import { MAX_CHAT_CHARS } from '../live/LiveConnection';
import type { LiveChatMessage, LivePerson, LiveSession } from '../live/LiveSession';

/** Bong bóng báo tin mới khi bảng đang đóng hiện bấy lâu (ms). */
const PEEK_MS = 5000;

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// ───────────────────────── biểu tượng ─────────────────────────

const svg = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const IconHand = ({ size = 16 }: { size?: number }) => (
  <svg {...svg} width={size} height={size} aria-hidden>
    <path d="M18 11V6a2 2 0 0 0-4 0v5" />
    <path d="M14 10V4a2 2 0 0 0-4 0v6" />
    <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
    <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
  </svg>
);

export const IconShare = ({ size = 16 }: { size?: number }) => (
  <svg {...svg} width={size} height={size} aria-hidden>
    <rect x="2" y="4" width="20" height="13" rx="2" />
    <path d="M8 21h8M12 17v4" />
    <path d="M12 13V8m-2.5 2.5L12 8l2.5 2.5" />
  </svg>
);

const IconPeople = () => (
  <svg {...svg} width={16} height={16} aria-hidden>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
  </svg>
);

const IconChat = () => (
  <svg {...svg} width={16} height={16} aria-hidden>
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </svg>
);

const IconSend = () => (
  <svg {...svg} width={16} height={16} aria-hidden>
    <path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z" />
  </svg>
);

const IconClose = () => (
  <svg {...svg} width={14} height={14} strokeWidth={2.2} aria-hidden>
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
);

// ───────────────────────── bảng ─────────────────────────

function useSessionVersion(session: LiveSession): void {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const off = session.subscribe(bump);
    bump();
    return off;
  }, [session]);
}

/** `slot`: chỗ trên hàng trên cùng để đặt nút (cạnh cụm góc phải); null = tự đặt ở góc phải. */
export function LivePanel({ session, slot }: { session: LiveSession; slot?: HTMLElement | null }) {
  useSessionVersion(session);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  /** Số tin chat đã thấy (bảng đang mở thì coi như đã đọc hết). */
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    if (open) setSeen(session.chatCount);
  }, [open, session.chatCount]);

  // Xem tạm: bấm ra ngoài bảng (lên đàn, thanh điều khiển…) hoặc Esc là đóng.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const teacher = session.role === 'teacher';
  const connected = session.status === 'open';
  const unread = open ? 0 : session.chatCount - seen;
  /** Số người khác trong lớp (không tính bản thân). */
  const others = session.people.filter((p) => !p.me).length;
  const hands = session.people.filter((p) => p.hand !== null).length;
  const asks = teacher ? session.people.filter((p) => p.share === 'asked').length : 0;
  const peek = usePeek(session, open);

  if (!open) {
    const title = t('Mở danh sách lớp và chat');
    const dock = (
      <div ref={root} className="live-panel-dock">
        <button type="button" className="live-panel-fab" title={title} aria-label={title} onClick={() => setOpen(true)}>
          <IconPeople />
          <span>{others}</span>
          {hands > 0 && (
            <span className="live-fab-badge hand" title={t('{n} người đang giơ tay', { n: hands })}>
              <IconHand size={13} />
              {hands}
            </span>
          )}
          {asks > 0 && (
            <span className="live-fab-badge share" title={t('{n} người xin chia sẻ phím đàn', { n: asks })}>
              <IconShare size={13} />
              {asks}
            </span>
          )}
          {unread > 0 && (
            <span className="live-fab-badge chat" title={t('{n} tin chưa đọc', { n: unread })}>
              <IconChat />
              {unread}
            </span>
          )}
        </button>
        {peek && !slot && (
          <button type="button" className="live-peek" onClick={() => setOpen(true)} aria-live="polite">
            {peek}
          </button>
        )}
      </div>
    );
    if (!slot) return dock;
    // Nút nằm trên hàng trên cùng; bong bóng vẽ ở lớp trên cùng của màn đàn (không bị thanh trạng thái / bảng che).
    return (
      <>
        {createPortal(dock, slot)}
        {peek && (
          <button type="button" className="live-peek floating" onClick={() => setOpen(true)} aria-live="polite">
            {peek}
          </button>
        )}
      </>
    );
  }

  const me = session.mine;
  return (
    <aside ref={root} className="live-panel open" aria-label={t('Lớp học trực tiếp')}>
      <header className="live-panel-head">
        <IconPeople />
        <b>{t('Trong lớp')}</b>
        <span className="live-panel-count" title={t('Không tính bạn')}>
          {others}
        </span>
        <span className="live-panel-spacer" />
        {isAndroid && !teacher && me && <LiveActions session={session} me={me} connected={connected} compact />}
        <button type="button" className="btn tiny live-panel-close" title={t('Thu gọn')} aria-label={t('Thu gọn')} onClick={() => setOpen(false)}>
          <IconClose />
        </button>
      </header>
      {isAndroid && !teacher && session.shareNote === 'denied' && (
        <small className="live-note head">{t('Giáo viên chưa đồng ý cho chia sẻ lúc này.')}</small>
      )}

      <ul className="live-people">
        {session.people.map((p) => (
          <PersonRow key={p.id} p={p} session={session} teacher={teacher} />
        ))}
        {!session.people.length && <li className="live-people-empty">{connected ? t('Chưa có ai') : t('Đang kết nối…')}</li>}
      </ul>

      {!teacher && me && !isAndroid && (
        <LiveActions session={session} me={me} connected={connected} />
      )}

      <Chat session={session} />
    </aside>
  );
}

/** Giơ tay + xin chia sẻ phím đàn (học trò). `compact`: chỉ biểu tượng, nằm ở đầu bảng cạnh nút đóng (Android). */
function LiveActions({ session, me, connected, compact = false }: { session: LiveSession; me: LivePerson; connected: boolean; compact?: boolean }) {
  const handTitle = me.hand !== null ? t('Hạ tay') : t('Giơ tay — giáo viên và cả lớp đều thấy');
  const shareTitle = !session.live
    ? t('Chờ giáo viên vào lớp để xin chia sẻ')
    : me.share === 'on'
      ? t('Dừng chia sẻ phím đàn')
      : me.share === 'asked'
        ? t('Huỷ xin chia sẻ')
        : t('Xin chia sẻ phím đàn của bạn cho cả lớp (giáo viên duyệt)');
  const shareLabel = me.share === 'on' ? t('Dừng chia sẻ') : me.share === 'asked' ? t('Đang chờ duyệt…') : t('Chia sẻ đàn');
  const buttons = (
    <>
      <button
        type="button"
        className={`btn live-act-hand${me.hand !== null ? ' active' : ''}${compact ? ' tiny' : ''}`}
        aria-pressed={me.hand !== null}
        aria-label={compact ? handTitle : undefined}
        disabled={!connected}
        title={handTitle}
        onClick={(e) => (e.currentTarget.blur(), session.raiseHand(me.hand === null))}
      >
        <IconHand />
        {!compact && (me.hand !== null ? t('Hạ tay') : t('Giơ tay'))}
      </button>
      <button
        type="button"
        className={`btn live-act-share${me.share ? ' active' : ''}${compact ? ' tiny' : ''}`}
        aria-pressed={me.share !== null}
        aria-label={compact ? `${shareLabel} — ${shareTitle}` : undefined}
        disabled={!connected || !session.live}
        title={shareTitle}
        onClick={(e) => (e.currentTarget.blur(), session.requestShare(me.share === null))}
      >
        <IconShare />
        {!compact && shareLabel}
      </button>
    </>
  );
  if (compact) return <span className="live-head-actions">{buttons}</span>;
  return (
    <div className="live-actions">
      {buttons}
      {session.shareNote === 'denied' && <small className="live-note">{t('Giáo viên chưa đồng ý cho chia sẻ lúc này.')}</small>}
    </div>
  );
}

/**
 * Bảng đang đóng: dòng báo ngắn khi có tin chat mới, người mới giơ tay, hoặc (giáo viên) người mới xin chia sẻ; tự tắt
 * sau PEEK_MS. null = không có gì để báo.
 */
function usePeek(session: LiveSession, open: boolean): string | null {
  const [peek, setPeek] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const prev = useRef({ chat: session.chatCount, hands: new Set<string>(), asks: new Set<string>() });
  const { chatCount, people } = session;
  useEffect(() => {
    const p = prev.current;
    const hands = new Set(people.filter((x) => x.hand !== null && !x.me).map((x) => x.id));
    const asks = new Set(people.filter((x) => x.share === 'asked').map((x) => x.id));
    let text: string | null = null;
    const newHand = people.find((x) => hands.has(x.id) && !p.hands.has(x.id));
    const newAsk = session.role === 'teacher' ? people.find((x) => asks.has(x.id) && !p.asks.has(x.id)) : undefined;
    const last = session.chat[session.chat.length - 1];
    if (newAsk) text = t('{name} xin chia sẻ phím đàn', { name: newAsk.name });
    else if (newHand) text = t('{name} đang giơ tay', { name: newHand.name });
    else if (chatCount > p.chat && last && !last.mine) text = `${last.name}: ${last.text}`;
    prev.current = { chat: chatCount, hands, asks };
    if (!text || open) return;
    setPeek(text);
    // Hẹn giờ giữ trong ref: danh sách đổi tiếp (người khác vào / ra) không huỷ lần tắt này.
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPeek(null), PEEK_MS);
  }, [chatCount, people, open, session]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (open) setPeek(null);
  }, [open]);
  return open ? null : peek;
}

function PersonRow({ p, session, teacher }: { p: LivePerson; session: LiveSession; teacher: boolean }) {
  const initial = (p.name.trim()[0] ?? '?').toUpperCase();
  return (
    <li className={`live-person${p.role === 'teacher' ? ' teacher' : ''}${p.share === 'on' ? ' sharing' : ''}`}>
      <span className="live-avatar" aria-hidden>
        {initial}
      </span>
      <span className="live-person-name">
        <span>
          {p.name}
          {p.me && <small> ({t('bạn')})</small>}
        </span>
        {p.role === 'teacher' && <small className="live-tag">{t('Giáo viên')}</small>}
        {p.share === 'on' && <small className="live-tag sharing">{t('Đang chia sẻ đàn')}</small>}
        {teacher && p.share === 'asked' && <small className="live-tag asked">{t('Xin chia sẻ đàn')}</small>}
      </span>
      {p.hand !== null &&
        (teacher ? (
          <button
            type="button"
            className="live-hand"
            title={t('{name} đang giơ tay — bấm để hạ tay giúp', { name: p.name })}
            aria-label={t('Hạ tay của {name}', { name: p.name })}
            onClick={(e) => (e.currentTarget.blur(), session.lowerHand(p.id))}
          >
            <IconHand />
          </button>
        ) : (
          <span className="live-hand" title={t('{name} đang giơ tay', { name: p.name })} role="img" aria-label={t('{name} đang giơ tay', { name: p.name })}>
            <IconHand />
          </span>
        ))}
      {teacher && p.share === 'asked' && (
        <span className="live-person-actions">
          <button type="button" className="btn tiny primary" onClick={(e) => (e.currentTarget.blur(), session.grant(p.id))}>
            {t('Đồng ý')}
          </button>
          <button type="button" className="btn tiny" onClick={(e) => (e.currentTarget.blur(), session.deny(p.id))}>
            {t('Từ chối')}
          </button>
        </span>
      )}
      {teacher && p.share === 'on' && (
        <span className="live-person-actions">
          <button type="button" className="btn tiny" onClick={(e) => (e.currentTarget.blur(), session.revoke())}>
            {t('Dừng')}
          </button>
        </span>
      )}
    </li>
  );
}

function Chat({ session }: { session: LiveSession }) {
  const [text, setText] = useState('');
  const list = useRef<HTMLOListElement>(null);
  /** Đang xem cuối danh sách → tin mới tự cuộn xuống; đã cuộn lên đọc tin cũ thì giữ nguyên. */
  const atBottom = useRef(true);
  const count = session.chatCount;
  useEffect(() => {
    const el = list.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [count]);

  const send = () => {
    if (session.sendChat(text)) setText('');
  };
  const len = [...text].length;
  return (
    <section className="live-chat" aria-label={t('Chat trong lớp')}>
      <ol
        ref={list}
        className="live-chat-list"
        aria-live="polite"
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {session.chat.length === 0 && <li className="live-chat-empty">{t('Tin nhắn chỉ có trong buổi học này — rời lớp là mất.')}</li>}
        {session.chat.map((m) => (
          <ChatLine key={m.id} m={m} />
        ))}
      </ol>
      <form
        className="live-chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          value={text}
          maxLength={MAX_CHAT_CHARS}
          placeholder={t('Nhắn cho cả lớp…')}
          aria-label={t('Nhắn cho cả lớp')}
          disabled={session.status !== 'open'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <button type="submit" className="btn primary" title={t('Gửi')} aria-label={t('Gửi')} disabled={!text.trim() || len > MAX_CHAT_CHARS || session.status !== 'open'}>
          <IconSend />
        </button>
      </form>
    </section>
  );
}

function ChatLine({ m }: { m: LiveChatMessage }) {
  return (
    <li className={`live-chat-line${m.mine ? ' mine' : ''}${m.role === 'teacher' ? ' teacher' : ''}`}>
      <span className="live-chat-meta">
        <b>{m.mine ? t('Bạn') : m.name}</b>
        <time dateTime={new Date(m.at).toISOString()}>{time(m.at)}</time>
      </span>
      <span className="live-chat-text">{m.text}</span>
    </li>
  );
}
