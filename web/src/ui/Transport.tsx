import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { PlaybackEngine } from '../audio/types';
import type { Hand, Song } from '../core/song';
import { SeekBar } from './SeekBar';
import { isTypingTarget } from './format';
import { SCORE_ACCEPT, SCORE_FORMATS_TEXT } from '../score/scoreFiles';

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
  onLoadDemo: () => void;
  /** Chữ hiện khi busy (mặc định "Đang đọc bài…"). */
  busyText?: string;
  /** Bảng bản nhạc: chỉ có khi bài mở từ MusicXML / OMR. */
  sheet?: { open: boolean; onToggle: () => void } | null;
  /** Bài đến từ OMR → liên kết mở lại màn hình kiểm tra. */
  onReview?: (() => void) | null;
}

/** Thanh điều khiển phát phía dưới: mở bài, phát/dừng, tua, tốc độ, loop A–B, tắt từng tay. */
export function Transport({
  player,
  song,
  busy,
  unlockAudio,
  onOpenFile,
  onLoadDemo,
  busyText,
  sheet,
  onReview,
}: TransportProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [playing, setPlaying] = useState(player.playing);
  const [rate, setRate] = useState(100); // %
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [muted, setMuted] = useState<Record<Hand, boolean>>({ L: false, R: false });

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
    player.play();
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
    (pct: number) => {
      const v = Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round(pct / RATE_STEP) * RATE_STEP));
      setRate(v);
      player.setRate(v / 100);
    },
    [player],
  );

  const toggleHand = useCallback(
    (hand: Hand) => {
      const next = !player.isHandMuted(hand);
      player.setHandMuted(hand, next);
      setMuted((m) => ({ ...m, [hand]: next }));
    },
    [player],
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

  return (
    <footer className="transport">
      <SeekBar player={player} duration={song?.duration ?? 0} loopA={loopA} loopB={loopB} />

      <div className="transport-row">
        <div className="group song">
          <Btn
            title={`Mở bài: ${SCORE_FORMATS_TEXT} — hoặc kéo thả vào cửa sổ. PDF/ảnh được nhận dạng bằng Audiveris.`}
            onClick={() => fileRef.current?.click()}
          >
            <IconFolder /> Mở bài
          </Btn>
          <Btn title="Tải bài mẫu hai tay" onClick={onLoadDemo} disabled={busy}>
            Bài mẫu
          </Btn>
          {sheet && (
            <Btn title="Hiện/ẩn bản nhạc (N)" onClick={sheet.onToggle} active={sheet.open}>
              <IconSheet /> Bản nhạc
            </Btn>
          )}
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
              <div className="song-sub">{busyText ?? 'Đang đọc bài…'}</div>
            ) : song ? (
              <>
                <div className="song-name" title={song.name}>
                  {song.name}
                </div>
                <div className="song-sub">
                  {song.notes.length.toLocaleString('vi-VN')} note · trái {handCount.L} · phải {handCount.R}
                  {onReview && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        className="link-btn"
                        title="Mở lại màn hình so bản gốc với bản nhận dạng"
                        onClick={(e) => {
                          e.currentTarget.blur();
                          onReview();
                        }}
                      >
                        Xem lại bản nhận dạng
                      </button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="song-sub">Chưa có bài — mở MIDI, MusicXML hoặc PDF, hay kéo thả vào đây</div>
            )}
          </div>
        </div>

        <div className="group center">
          <Btn
            className="play"
            title={playing ? 'Tạm dừng (Space)' : 'Phát (Space)'}
            onClick={togglePlay}
            disabled={!song}
          >
            {playing ? <IconPause /> : <IconPlay />}
          </Btn>
        </div>

        <div className="group controls">
          <label className="tempo" title="Tốc độ phát (− / =)">
            <span className="label">Tốc độ</span>
            <input
              type="range"
              min={RATE_MIN}
              max={RATE_MAX}
              step={RATE_STEP}
              value={rate}
              onChange={(e) => changeRate(Number(e.target.value))}
              onPointerUp={(e) => e.currentTarget.blur()}
              onDoubleClick={() => changeRate(100)}
            />
            <span className="value">{rate}%</span>
          </label>

          <div className="segment loop" role="group" aria-label="Lặp đoạn A–B">
            <span className="label">Lặp</span>
            <Btn title="Đặt điểm A tại vị trí hiện tại ([)" onClick={markA} disabled={!song} active={loopA !== null}>
              A
            </Btn>
            <Btn title="Đặt điểm B tại vị trí hiện tại (])" onClick={markB} disabled={!song} active={loopB !== null}>
              B
            </Btn>
            <Btn title="Bỏ lặp (\)" onClick={clearLoop} disabled={loopA === null && loopB === null}>
              ✕
            </Btn>
          </div>

          <div className="segment" role="group" aria-label="Tắt tiếng từng tay">
            <HandToggle hand="L" muted={muted.L} onClick={() => toggleHand('L')} />
            <HandToggle hand="R" muted={muted.R} onClick={() => toggleHand('R')} />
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

function HandToggle({ hand, muted, onClick }: { hand: Hand; muted: boolean; onClick: () => void }) {
  const name = hand === 'L' ? 'Tay trái' : 'Tay phải';
  return (
    <button
      type="button"
      className={`btn hand hand-${hand}${muted ? ' muted' : ''}`}
      title={`${muted ? 'Bật' : 'Tắt'} tiếng ${name.toLowerCase()} (${hand === 'L' ? '1' : '2'})`}
      aria-pressed={!muted}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
    >
      <span className="dot" />
      {name}
    </button>
  );
}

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

const IconSheet = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
    <path d="M3 7h18M3 10.5h18M3 14h18M3 17.5h18" stroke="currentColor" strokeWidth="1.2" fill="none" opacity="0.7" />
    <ellipse cx="9" cy="15.8" rx="2.2" ry="1.6" fill="currentColor" transform="rotate(-20 9 15.8)" />
    <path d="M11 15.4V5.5l4 1.5" stroke="currentColor" strokeWidth="1.6" fill="none" />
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
