import { useEffect, useRef } from 'react';
import type { PlaybackEngine } from '../audio/types';
import { formatTime } from './format';

interface SeekBarProps {
  player: PlaybackEngine;
  duration: number;
  loopA: number | null;
  loopB: number | null;
}

/**
 * Thanh tua + thời gian. Vị trí phát được cập nhật bằng requestAnimationFrame ghi thẳng
 * vào DOM (không qua state React) để không re-render mỗi frame.
 */
export function SeekBar({ player, duration, loopA, loopB }: SeekBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let raf = 0;
    let shownSecond = -1;
    let shownPct = -1;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const t = Math.min(Math.max(player.time, 0), duration);
      const pct = duration > 0 ? (t / duration) * 100 : 0;
      if (Math.abs(pct - shownPct) > 0.01) {
        shownPct = pct;
        fillRef.current!.style.width = `${pct}%`;
        thumbRef.current!.style.left = `${pct}%`;
      }
      const second = Math.floor(t);
      if (second !== shownSecond) {
        shownSecond = second;
        timeRef.current!.textContent = formatTime(t);
      }
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [player, duration]);

  // Kéo để tua: tạm dừng trong lúc kéo cho khỏi vấp tiếng, thả ra thì phát tiếp.
  useEffect(() => {
    const bar = barRef.current!;
    let dragging = false;
    let resume = false;
    const timeAt = (e: PointerEvent) => {
      const rect = bar.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      return frac * duration;
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || duration <= 0) return;
      dragging = true;
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('dragging');
      resume = player.playing;
      if (resume) player.pause();
      player.seek(timeAt(e));
    };
    const move = (e: PointerEvent) => {
      if (dragging) player.seek(timeAt(e));
    };
    const up = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      bar.classList.remove('dragging');
      if (bar.hasPointerCapture(e.pointerId)) bar.releasePointerCapture(e.pointerId);
      if (resume) player.play();
    };
    bar.addEventListener('pointerdown', down);
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
    return () => {
      bar.removeEventListener('pointerdown', down);
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
    };
  }, [player, duration]);

  const pct = (t: number) => `${duration > 0 ? (t / duration) * 100 : 0}%`;
  const hasLoop = loopA !== null && loopB !== null;

  return (
    <div className="seek">
      <span className="time" ref={timeRef}>
        0:00
      </span>
      <div className={`seek-bar${duration > 0 ? '' : ' disabled'}`} ref={barRef}>
        <div className="seek-track">
          {hasLoop && <div className="seek-loop" style={{ left: pct(loopA), width: pct(loopB - loopA) }} />}
          <div className="seek-fill" ref={fillRef} />
        </div>
        {loopA !== null && (
          <div className="seek-marker" style={{ left: pct(loopA) }}>
            A
          </div>
        )}
        {loopB !== null && (
          <div className="seek-marker" style={{ left: pct(loopB) }}>
            B
          </div>
        )}
        <div className="seek-thumb" ref={thumbRef} />
      </div>
      <span className="time">{formatTime(duration)}</span>
    </div>
  );
}
