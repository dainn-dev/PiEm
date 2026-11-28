import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { PlaybackEngine } from '../audio/types';
import type { Hand, Song } from '../core/song';
import { SeekBar } from './SeekBar';
import { announcePopover, isTypingTarget, onOtherPopover } from './format';
import { SCORE_ACCEPT, scoreFormatsText } from '../score/scoreFiles';
import type { MetronomeController } from '../audio/MetronomeController';
import { MetronomeButton } from './MetronomePanel';
import type { PracticeController } from '../practice/PracticeController';
import { t, fmtInt } from '../i18n';
import { useMediaQuery } from './useMediaQuery';

/** Màn thấp (điện thoại ngang): công cụ gom vào nút "⋯" (khớp @media (max-height: 600px) trong styles.css). */
const COMPACT_QUERY = '(max-height: 600px)';

const RATE_MIN = 25;
const RATE_MAX = 150;
const RATE_STEP = 5;
const SEEK_STEP = 5; // giây, phím ← →

interface TransportProps {
  player: PlaybackEngine;
  song: Song | null;
  busy: boolean;
  /** Mở khoá AudioContext trong sự kiện người dùng, trước khi play(). */
  unlockAudio: () => void;
  onOpenFile: (file: File) => void;
  /** Chữ hiện khi busy (mặc định "Đang đọc bài…"). */
  busyText?: string;
  /** Bảng bản nhạc: chỉ có khi bài mở từ MusicXML / OMR. */
  sheet?: { open: boolean; onToggle: () => void } | null;
  /** Bài đến từ OMR → liên kết mở lại màn hình kiểm tra. */
  onReview?: (() => void) | null;
  /** Máy đếm nhịp (nút "Gõ nhịp"). */
  metronome?: MetronomeController;
  /** Nút Học (trò Tìm phím), đặt cạnh nút Gõ nhịp. */
  learn?: ReactNode;
  /**
   * Luyện tập / Chờ phím: hai nút tay chọn tay người chơi tự đánh (thay cho cụm Trái / Phải / Cả hai ở thanh luyện
   * tập). Chế độ Nghe: hai nút tay bật/tắt tiếng như cũ.
   */
  practice?: PracticeController;
  /** Nút bật / tắt đàn 3D (đàn đang ẩn: hidden = true). */
  piano?: { hidden: boolean; onToggle: () => void };
}

/** Thanh điều khiển phát phía dưới: mở bài, phát/dừng, tua, tốc độ, loop A–B, tắt từng tay. */
export function Transport({
  player,
  song,
  busy,
  unlockAudio,
  onOpenFile,
  busyText,
  sheet,
  onReview,
  metronome,
  learn,
  practice,
  piano,
}: TransportProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const compact = useMediaQuery(COMPACT_QUERY);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(player.playing);
  const [rate, setRate] = useState(100); // %
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [muted, setMuted] = useState<Record<Hand, boolean>>({ L: false, R: false });
  // Tay người chơi tự đánh (null = chế độ Nghe → nút tay là bật/tắt tiếng).
  const [playHands, setPlayHands] = useState<Record<Hand, boolean> | null>(practice?.active ? { ...practice.hands } : null);
  useEffect(() => {
    if (!practice) return;
    const sync = () => setPlayHands(practice.active ? { ...practice.hands } : null);
    sync();
    return practice.onChange(sync);
  }, [practice]);

  // Chỉ re-render khi player báo đổi trạng thái (play/pause/seek/load/hết bài), không theo frame.
  // Player là nguồn sự thật: đồng bộ lại cả tốc độ và tắt tay (có thể bị đổi từ nơi khác).
  useEffect(
    () =>
      player.onChange(() => {
        setPlaying(player.playing);
        setRate(Math.round(player.rate * 100));
        setMuted({ L: player.isHandMuted('L'), R: player.isHandMuted('R') });
      }),
    [player],
  );

  useEffect(() => {
    if (!compact) setToolsOpen(false);
  }, [compact]);
  // Mở bảng khác (Gõ nhịp) → đóng bảng "⋯", khỏi đè lên nhau.
  useEffect(() => onOtherPopover('tools', () => setToolsOpen(false)), []);
  useEffect(() => {
    if (toolsOpen) announcePopover('tools');
  }, [toolsOpen]);
  useEffect(() => {
    if (!toolsOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!toolsRef.current?.contains(e.target as Node)) setToolsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setToolsOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [toolsOpen]);

  // Bài mới: bỏ loop cũ. Tốc độ và tắt tay do Player giữ qua các lần load.
  useEffect(() => {
    if (!song) return;
    setLoopA(null);
    setLoopB(null);
    player.setLoop(null);
    setPlaying(player.playing);
  }, [player, song]); // cố ý chỉ chạy khi đổi bài

  const togglePlay = useCallback(() => {
    if (!song) return;
    if (player.playing) {
      player.pause();
      return;
    }
    unlockAudio();
    if (player.time >= song.duration - 0.01) player.seek(player.loop?.[0] ?? 0);
    player.play({ countIn: true }); // người dùng bấm Phát → đếm vào nếu đang bật
  }, [player, song, unlockAudio]);

  const applyLoop = useCallback(
    (a: number | null, b: number | null) => {
      setLoopA(a);
      setLoopB(b);
      player.setLoop(a !== null && b !== null && b > a ? [a, b] : null);
    },
    [player],
  );

  const markA = useCallback(() => {
    if (!song) return;
    const a = player.time;
    applyLoop(a, loopB !== null && loopB > a ? loopB : null);
  }, [player, song, loopB, applyLoop]);

  const markB = useCallback(() => {
    if (!song) return;
    const b = player.time;
    const a = loopA ?? 0;
    if (b <= a + 0.05) return; // B phải sau A
    applyLoop(a, b);
  }, [player, song, loopA, applyLoop]);

  const clearLoop = useCallback(() => applyLoop(null, null), [applyLoop]);

  const changeRate = useCallback(
    (pct: number, exact = false) => {
      // − / + và phím tắt đi từng nấc 5%; số gõ vào ô tốc độ lấy đúng giá trị (làm tròn tới 1%).
      const raw = exact ? Math.round(pct) : Math.round(pct / RATE_STEP) * RATE_STEP;
      const v = Math.min(RATE_MAX, Math.max(RATE_MIN, raw));
      setRate(v);
      player.setRate(v / 100);
    },
    [player],
  );
  // Gõ tốc độ: bấm vào số % để sửa (Enter / bấm ra ngoài = áp dụng, Esc = bỏ).
  const [editingRate, setEditingRate] = useState<string | null>(null);
  const commitRate = (text: string | null) => {
    setEditingRate(null);
    const n = Number(text?.replace(/[^0-9.]/g, ''));
    if (text !== null && text.trim() !== '' && Number.isFinite(n)) changeRate(n, true);
  };

  const toggleHand = useCallback(
    (hand: Hand) => {
      if (practice?.active) {
        // Đổi tay tự đánh; luôn giữ ít nhất một tay (bấm tay duy nhất đang tự đánh → không đổi).
        const h = practice.hands;
        practice.setHands({ ...h, [hand]: !h[hand] });
        return;
      }
      const next = !player.isHandMuted(hand);
      player.setHandMuted(hand, next);
      setMuted((m) => ({ ...m, [hand]: next }));
    },
    [player, practice],
  );

  const seekBy = useCallback(
    (delta: number) => {
      if (!song) return;
      player.seek(Math.min(song.duration, Math.max(0, player.time + delta)));
    },
    [player, song],
  );

  // Phím tắt. Tránh các phím đàn của bàn phím máy tính: A W S E D F T G Y H U J K O L P ; Z X.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      const actions: Record<string, () => void> = {
        Space: togglePlay,
        ArrowLeft: () => seekBy(-SEEK_STEP),
        ArrowRight: () => seekBy(SEEK_STEP),
        Home: () => song && player.seek(0),
        BracketLeft: markA,
        BracketRight: markB,
        Backslash: clearLoop,
        Minus: () => changeRate(rate - RATE_STEP),
        Equal: () => changeRate(rate + RATE_STEP),
        Digit1: () => toggleHand('L'),
        Digit2: () => toggleHand('R'),
      };
      const action = actions[e.code];
      if (!action) return;
      e.preventDefault(); // Space không cuộn trang / không "bấm" lại nút đang focus
      if (e.repeat && e.code !== 'ArrowLeft' && e.code !== 'ArrowRight') return;
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [player, song, rate, togglePlay, seekBy, markA, markB, clearLoop, changeRate, toggleHand]);

  const handCount = useMemo(() => {
    const count: Record<Hand, number> = { L: 0, R: 0 };
    for (const note of song?.notes ?? []) count[note.hand]++;
    return count;
  }, [song]);

  const openTitle = t('Mở bài: {formats} — hoặc kéo thả vào cửa sổ. PDF/ảnh được nhận dạng bằng Audiveris.', { formats: scoreFormatsText() });
  const openFile = () => {
    setToolsOpen(false);
    fileRef.current?.click();
  };

  return (
    <footer className="transport">
      <SeekBar player={player} duration={song?.duration ?? 0} loopA={loopA} loopB={loopB} />

      <div className="transport-row">
        <div className="group song">
          {/* Desktop: các công cụ nằm thẳng trên thanh (khung bọc display: contents). Màn thấp: gom vào nút "⋯",
              bấm mở bảng công cụ nổi phía trên thanh (lặp A–B vẫn nằm trên thanh). */}
          <div ref={toolsRef} className={`transport-tools-wrap${toolsOpen ? ' open' : ''}`}>
            {/* Màn thấp: "Mở bài" nằm ngay trên thanh (chỉ biểu tượng), không vào bảng "⋯". */}
            {compact && (
              <Btn className="tools-open" title={openTitle} onClick={openFile}>
                <IconFolder />
              </Btn>
            )}
            {compact && (
              <Btn className="tools-more" title={t('Công cụ')} active={toolsOpen} onClick={() => setToolsOpen((o) => !o)}>
                <IconMore />
              </Btn>
            )}
            {/* Gõ nhịp nằm ngoài bảng "⋯" ở màn thấp: bảng nổi của nó không bị bảng công cụ (cuộn được) cắt mất. */}
            {compact && metronome && <MetronomeButton controller={metronome} />}
            <div className="transport-tools">
              {!compact && (
                <Btn title={openTitle} onClick={openFile}>
                  <IconFolder /> {t('Mở bài')}
                </Btn>
              )}
              {sheet && (
                <Btn title={t('Hiện/ẩn bản nhạc (N)')} onClick={sheet.onToggle} active={sheet.open}>
                  <IconSheet /> {t('Bản nhạc')}
                </Btn>
              )}
              {!compact && metronome && <MetronomeButton controller={metronome} />}
              {learn}
              {piano && (
                <Btn title={t('Hiện/ẩn đàn 3D')} onClick={piano.onToggle} active={!piano.hidden}>
                  <IconKeys /> {t('Đàn 3D')}
                </Btn>
              )}
            </div>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept={SCORE_ACCEPT}
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onOpenFile(file);
              e.target.value = '';
            }}
          />
          <div className="song-meta">
            {busy ? (
              <div className="song-sub">{busyText ?? t('Đang đọc bài…')}</div>
            ) : song ? (
              <>
                <div className="song-name" title={song.name}>
                  {song.name}
                </div>
                <div className="song-sub">
                  {t('{n} note · trái {l} · phải {r}', { n: fmtInt(song.notes.length), l: handCount.L, r: handCount.R })}
                  {onReview && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        className="link-btn"
                        title={t('Mở lại màn hình so bản gốc với bản nhận dạng')}
                        onClick={(e) => {
                          e.currentTarget.blur();
                          onReview();
                        }}
                      >
                        {t('Xem lại bản nhận dạng')}
                      </button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="song-sub">{t('Chưa có bài — mở MIDI, MusicXML hoặc PDF, hay kéo thả vào đây')}</div>
            )}
          </div>
        </div>

        <div className="group center">
          <Btn
            className="play"
            title={playing ? t('Tạm dừng (Space)') : t('Phát (Space)')}
            onClick={togglePlay}
            disabled={!song}
          >
            {playing ? <IconPause /> : <IconPlay />}
          </Btn>
        </div>

        <div className="group controls">
          <div className="tempo" role="group" aria-label={t('Tốc độ phát')}>
            <span className="label">{t('Tốc độ')}</span>
            {/* − / + bấm từng nấc 5%, phần trăm ở giữa (không dùng thanh kéo: khó chạm trúng trên điện thoại). */}
            <Btn
              className="tempo-step"
              title={t('Chậm hơn {n}% (−)', { n: RATE_STEP })}
              onClick={() => changeRate(rate - RATE_STEP)}
              disabled={rate <= RATE_MIN}
            >
              <IconMinus />
            </Btn>
            {editingRate === null ? (
              <button
                type="button"
                className="value value-edit"
                aria-live="polite"
                title={t('Bấm để gõ tốc độ ({min}–{max}%) · − / = đổi từng nấc', { min: RATE_MIN, max: RATE_MAX })}
                onClick={() => setEditingRate(String(rate))}
              >
                {rate}%
              </button>
            ) : (
              <input
                className="value value-input"
                type="text"
                inputMode="numeric"
                autoFocus
                size={4}
                maxLength={3}
                value={editingRate}
                aria-label={t('Tốc độ phát (%)')}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setEditingRate(e.target.value.replace(/[^0-9]/g, ''))}
                onBlur={(e) => commitRate(e.currentTarget.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') commitRate(e.currentTarget.value);
                  else if (e.key === 'Escape') setEditingRate(null);
                }}
              />
            )}
            <Btn
              className="tempo-step"
              title={t('Nhanh hơn {n}% (=)', { n: RATE_STEP })}
              onClick={() => changeRate(rate + RATE_STEP)}
              disabled={rate >= RATE_MAX}
            >
              <IconPlus />
            </Btn>
          </div>

          <div className="segment loop" role="group" aria-label={t('Lặp đoạn A–B')}>
            <span className="label">{t('Lặp')}</span>
            <Btn title={t('Đặt điểm A tại vị trí hiện tại ([)')} onClick={markA} disabled={!song} active={loopA !== null}>
              A
            </Btn>
            <Btn title={t('Đặt điểm B tại vị trí hiện tại (])')} onClick={markB} disabled={!song} active={loopB !== null}>
              B
            </Btn>
            <Btn title={t('Bỏ lặp (\\)')} onClick={clearLoop} disabled={loopA === null && loopB === null}>
              ✕
            </Btn>
          </div>

          <div className="segment" role="group" aria-label={t('Tắt tiếng từng tay')}>
            <HandToggle hand="L" muted={muted.L} playing={playHands?.L ?? null} onClick={() => toggleHand('L')} />
            <HandToggle hand="R" muted={muted.R} playing={playHands?.R ?? null} onClick={() => toggleHand('R')} />
          </div>
        </div>
      </div>
    </footer>
  );
}

// ------------------------------------------------------------------ phần nhỏ

interface BtnProps {
  children: ReactNode;
  onClick: () => void;
  title?: string;
  className?: string;
  disabled?: boolean;
  active?: boolean;
}

/** Nút không giữ focus sau khi bấm, để Space/phím đàn không kích hoạt lại nút. */
function Btn({ children, onClick, title, className, disabled, active }: BtnProps) {
  return (
    <button
      type="button"
      className={`btn${className ? ` ${className}` : ''}${active ? ' active' : ''}`}
      title={title}
      disabled={disabled}
      aria-pressed={active}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        e.currentTarget.blur();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

/**
 * Nút một tay. `playing` = null: chế độ Nghe, nút bật/tắt tiếng tay đó. `playing` = true/false: Luyện tập / Chờ phím,
 * true = người chơi tự đánh tay này (sáng màu tay), false = app phát tay này (xám).
 */
function HandToggle({ hand, muted, playing, onClick }: { hand: Hand; muted: boolean; playing: boolean | null; onClick: () => void }) {
  const name = hand === 'L' ? t('Tay trái') : t('Tay phải');
  const practice = playing !== null;
  const title = practice
    ? hand === 'L'
      ? playing
        ? t('Bạn đang chơi tay trái (1) — bấm để app phát tay này')
        : t('App đang phát tay trái (1) — bấm để tự chơi tay này')
      : playing
        ? t('Bạn đang chơi tay phải (2) — bấm để app phát tay này')
        : t('App đang phát tay phải (2) — bấm để tự chơi tay này')
    : hand === 'L'
      ? muted
        ? t('Bật tiếng tay trái (1)')
        : t('Tắt tiếng tay trái (1)')
      : muted
        ? t('Bật tiếng tay phải (2)')
        : t('Tắt tiếng tay phải (2)');
  return (
    <button
      type="button"
      className={`btn hand hand-${hand}${practice ? (playing ? ' playing' : ' app') : muted ? ' muted' : ''}`}
      title={title}
      aria-pressed={practice ? !!playing : !muted}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
    >
      <IconHand hand={hand} />
      {name}
    </button>
  );
}

/**
 * Bàn tay nhìn từ mu bàn tay (góc người chơi nhìn tay mình trên phím): tay phải ngón cái bên trái,
 * tay trái là ảnh lật gương. Màu theo tay đặt trong CSS (.hand-icon).
 */
const IconHand = ({ hand }: { hand: Hand }) => (
  <svg
    className="hand-icon"
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <g transform={hand === 'L' ? 'matrix(-1 0 0 1 24 0)' : undefined}>
      {/* 4 ngón */}
      <path d="M9 11.5V5.2M12 11V3.6M15 11V4.4M18 12V7" />
      {/* lòng / mu bàn tay */}
      <path d="M7.4 12.2v3.6a6 6 0 0 0 6 6h.4a5.2 5.2 0 0 0 5.2-5.2V11" />
      {/* ngón cái */}
      <path d="M7.4 15.2 4.6 12.4a1.5 1.5 0 0 1 2.1-2.1l.7.7" />
    </g>
  </svg>
);

const IconPlay = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
    <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
  </svg>
);

const IconPause = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
    <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" />
  </svg>
);

const IconMinus = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
    <path d="M6 12h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const IconPlus = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
    <path d="M6 12h12M12 6v12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const IconSheet = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
    <path d="M3 7h18M3 10.5h18M3 14h18M3 17.5h18" stroke="currentColor" strokeWidth="1.2" fill="none" opacity="0.7" />
    <ellipse cx="9" cy="15.8" rx="2.2" ry="1.6" fill="currentColor" transform="rotate(-20 9 15.8)" />
    <path d="M11 15.4V5.5l4 1.5" stroke="currentColor" strokeWidth="1.6" fill="none" />
  </svg>
);

const IconKeys = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M8 5v9M12 5v9M16 5v9M8 14v5M12 14v5M16 14v5" />
  </svg>
);

const IconMore = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden>
    <circle cx="5" cy="12" r="1.8" />
    <circle cx="12" cy="12" r="1.8" />
    <circle cx="19" cy="12" r="1.8" />
  </svg>
);

const IconFolder = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
    <path
      d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2h8.8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    />
  </svg>
);
