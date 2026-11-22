// Gõ lời cho bè đang sửa: bắt đầu từ nốt đang chọn sớm nhất (không chọn → đầu bè). Dấu cách sang nốt kế, "-" tách âm
// tiết, "_" kéo dài; Tab đổi lời 1 / lời 2. Mỗi lần gõ áp ngay (gộp thành một bước hoàn tác).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComposeController, ComposeSnapshot } from '../../compose/ComposeController';
import { lyricTargets, lyricsToText, parseLyrics } from '../../compose/lyrics';
import { t } from '../../i18n';
import { Btn } from './common';

export function LyricEditor({ ctl, snap, onClose }: { ctl: ComposeController; snap: ComposeSnapshot; onClose: () => void }) {
  const part = snap.part;
  const [line, setLine] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  /** Nốt bắt đầu: nốt đang chọn sớm nhất của bè. */
  const fromId = useMemo(() => {
    if (!part || !snap.selection.size) return null;
    let best: { id: string; tick: number; midi: number } | null = null;
    for (const n of part.notes) {
      if (!snap.selection.has(n.id)) continue;
      if (!best || n.tick < best.tick || (n.tick === best.tick && n.midi > best.midi)) best = n;
    }
    return best?.id ?? null;
  }, [part, snap.selection]);
  const partId = part?.id ?? '';
  const [text, setText] = useState('');
  // Đổi bè / nốt bắt đầu / dòng lời → nạp lại chuỗi từ bài (không nạp lại khi chính ô này sửa bài).
  useEffect(() => {
    const p = ctl.getSnapshot().part;
    setText(p ? lyricsToText(p, line, fromId) : '');
  }, [ctl, partId, fromId, line]);
  if (!part) return null;
  const targets = lyricTargets(part, fromId);
  const used = Math.min(parseLyrics(text).length, targets.length);
  const startNote = fromId ? part.notes.find((n) => n.id === fromId) : targets[0];
  const measures = snap.compiled?.measures ?? [];
  const startMeasure = startNote ? measures.findIndex((m) => startNote.tick >= m.start && startNote.tick < m.end) + 1 : 0;
  return (
    <div className="cmp-lyrics" data-compose-lyrics="">
      <div className="cmp-lyrics-head">
        <span className="cmp-side-title">{t('Lời')}</span>
        <div className="seg cmp-seg" role="group" aria-label={t('Dòng lời')}>
          {[0, 1].map((l) => (
            <button
              key={l}
              type="button"
              className={`seg-btn${line === l ? ' active' : ''}`}
              aria-pressed={line === l}
              onClick={() => {
                setLine(l);
                inputRef.current?.focus();
              }}
            >
              {t('Lời {n}', { n: l + 1 })}
            </button>
          ))}
        </div>
        <span className="cmp-side-sub">
          {targets.length === 0
            ? t('Bè chưa có nốt — vẽ giai điệu trước rồi gõ lời')
            : t('Từ ô {m} · {u}/{n} nốt có lời', { m: startMeasure || 1, u: used, n: targets.length })}
        </span>
        <span className="cmp-spacer" />
        <Btn className="tiny" onClick={onClose} ariaLabel={t('Đóng')}>
          ✕
        </Btn>
      </div>
      <input
        ref={inputRef}
        className="cmp-lyrics-input"
        value={text}
        disabled={!targets.length}
        spellCheck={false}
        placeholder={t('Gõ lời: dấu cách = nốt kế · "-" tách âm tiết · "_" kéo dài · Tab = lời 2')}
        aria-label={t('Lời {n}', { n: line + 1 })}
        onChange={(e) => {
          setText(e.target.value);
          ctl.applyLyrics(fromId, e.target.value, line);
        }}
        onBlur={() => ctl.endCoalesce()}
        onKeyDown={(e) => {
          if (e.key === 'Tab') {
            e.preventDefault();
            ctl.endCoalesce();
            setLine((l) => (l === 0 ? 1 : 0));
          } else if (e.key === 'Enter' || e.key === 'Escape') {
            ctl.endCoalesce();
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
    </div>
  );
}
