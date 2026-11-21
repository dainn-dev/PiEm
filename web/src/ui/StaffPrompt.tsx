import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import type { Rhythm } from '../learn/levels';
import type { Spelled } from '../learn/theory';
import { renderScore } from '../score/osmd';

const MUSIC_COLOR = '#484a50';
const DONE_COLOR = '#16a34a';
const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const ACCIDENTAL: Record<number, string> = { [-2]: 'flat-flat', [-1]: 'flat', 1: 'sharp', 2: 'double-sharp' };

/** Trạng thái một nốt của tiết tấu: trúng · trúng nhưng lệch nhiều · trượt · app đang gõ mẫu. */
export type RhythmMark = 'hit' | 'off' | 'miss' | 'demo' | null;

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1"><part-list><score-part id="P1"><part-name print-object="no">P</part-name></score-part></part-list>`;

/** MusicXML một ô nhịp: một nốt tròn, hoặc chuỗi nốt đen; nốt đã chơi đúng tô xanh. */
function staffXml(notes: Spelled[], clef: 'treble' | 'bass', done: number): string {
  const whole = notes.length === 1;
  const body = notes
    .map((n, i) => {
      const alter = n.alter ? `<alter>${n.alter}</alter>` : '';
      const acc = n.alter ? `<accidental>${ACCIDENTAL[n.alter]}</accidental>` : '';
      const color = i < done ? ` color="${DONE_COLOR}"` : '';
      return `<note><pitch><step>${STEPS[n.letter]}</step>${alter}<octave>${n.octave}</octave></pitch><duration>${whole ? 4 : 1}</duration><type>${whole ? 'whole' : 'quarter'}</type>${acc}<notehead${color}>normal</notehead></note>`;
    })
    .join('');
  const sign = clef === 'treble' ? '<sign>G</sign><line>2</line>' : '<sign>F</sign><line>4</line>';
  const beats = whole ? 4 : notes.length;
  return `${HEAD}
<part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><time print-object="no"><beats>${beats}</beats><beat-type>4</beat-type></time><clef>${sign}</clef></attributes>${body}<barline location="right"><bar-style>none</bar-style></barline></measure></part></score-partwise>`;
}

/** Trường độ (phách) → hình nốt MusicXML và có chấm dôi không. */
const NOTE_TYPES: [number, string, boolean][] = [
  [4, 'whole', false],
  [3, 'half', true],
  [2, 'half', false],
  [1.5, 'quarter', true],
  [1, 'quarter', false],
  [0.75, 'eighth', true],
  [0.5, 'eighth', false],
  [0.25, '16th', false],
];
const DIVISIONS = 4;
const typeOf = (beats: number) => NOTE_TYPES.find(([b]) => Math.abs(b - beats) < 1e-6) ?? NOTE_TYPES[4];

/** MusicXML tiết tấu trên khuông bộ gõ một dòng: chia ô nhịp, chấm dôi, dấu lặng, nối móc đơn trong cùng một phách. */
function rhythmXml(r: Rhythm): string {
  const items = r.durations.map((d) => ({ d, len: Math.abs(d), rest: d < 0 }));
  // Vị trí từng nốt trong ô nhịp → ô nhịp và nhóm phách (nối dấu móc).
  let pos = 0;
  const placed = items.map((it) => {
    const p = { ...it, bar: Math.floor(pos / r.beats + 1e-9), beat: Math.floor((pos % r.beats) + 1e-9), at: pos, beam: '' };
    pos += it.len;
    return p;
  });
  for (let i = 0; i < placed.length; ) {
    const beamable = (k: number) => k < placed.length && !placed[k].rest && placed[k].len < 1 && placed[k].bar === placed[i].bar && placed[k].beat === placed[i].beat;
    let j = i;
    while (beamable(j)) j++;
    if (j - i >= 2) for (let k = i; k < j; k++) placed[k].beam = k === i ? 'begin' : k === j - 1 ? 'end' : 'continue';
    i = Math.max(j, i + 1);
  }
  const bars: string[] = [];
  for (const p of placed) {
    const [, type, dot] = typeOf(p.len);
    const dur = Math.round(p.len * DIVISIONS);
    const head = p.rest ? '<rest/>' : '<unpitched><display-step>B</display-step><display-octave>4</display-octave></unpitched>';
    const extra = p.rest ? '' : `<stem>up</stem>${p.beam ? `<beam number="1">${p.beam}</beam>` : ''}`;
    bars[p.bar] = (bars[p.bar] ?? '') + `<note>${head}<duration>${dur}</duration><voice>1</voice><type>${type}</type>${dot ? '<dot/>' : ''}${extra}</note>`;
  }
  const measures = bars
    .map((body, i) => {
      const attrs =
        i === 0
          ? `<attributes><divisions>${DIVISIONS}</divisions><key><fifths>0</fifths></key><time><beats>${r.beats}</beats><beat-type>4</beat-type></time><clef><sign>percussion</sign></clef><staff-details><staff-lines>1</staff-lines></staff-details></attributes>`
          : '';
      const bar = i === bars.length - 1 ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : '';
      return `<measure number="${i + 1}">${attrs}${body}${bar}</measure>`;
    })
    .join('');
  return `${HEAD}
<part id="P1">${measures}</part></score-partwise>`;
}

interface StaffPromptProps {
  /** Đọc nốt: các nốt (1 = nốt tròn, nhiều = nốt đen), khoá, số nốt đã chơi đúng (tô xanh). */
  notes?: Spelled[];
  clef?: 'treble' | 'bass';
  done?: number;
  /** Bài Nhịp: tiết tấu (vẽ trên khuông bộ gõ một dòng, có số chỉ nhịp) và trạng thái từng nốt kêu. */
  rhythm?: Rhythm;
  marks?: RhythmMark[];
}

/** Khuông nhạc nhỏ cho bài Đọc nốt và bài Nhịp (vẽ bằng OSMD, nạp lười). */
export function StaffPrompt({ notes = [], clef = 'treble', done = 0, rhythm, marks }: StaffPromptProps) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  // Lần vẽ thứ mấy: tô màu nốt tiết tấu sau mỗi lần vẽ lại.
  const [version, setVersion] = useState(0);
  const xml = useMemo(() => (rhythm ? rhythmXml(rhythm) : staffXml(notes, clef, done)), [rhythm, notes, clef, done]);
  const zoom = rhythm ? 1 : notes.length === 1 ? 1.25 : 1.05;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let cancelled = false;
    // Giữ bản vẽ cũ tới khi bản mới xong (tránh nháy), vẽ vào khung tạm rồi thay.
    const tmp = document.createElement('div');
    tmp.style.width = `${el.clientWidth || 320}px`;
    tmp.style.position = 'absolute';
    tmp.style.visibility = 'hidden';
    document.body.appendChild(tmp);
    renderScore(tmp, xml, {
      zoom,
      drawingParameters: 'compacttight',
      drawTitle: false,
      drawSubtitle: false,
      drawComposer: false,
      drawLyricist: false,
      drawCredits: false,
      drawPartNames: false,
      drawPartAbbreviations: false,
      drawMeasureNumbers: false,
      drawTimeSignatures: !!rhythm,
      drawFingerings: false,
      // Tiết tấu: trải đều cả bề ngang để dễ thấy khoảng cách giữa các phách.
      stretchLastSystemLine: !!rhythm,
      defaultColorMusic: MUSIC_COLOR,
      defaultColorNotehead: MUSIC_COLOR,
      defaultColorStem: MUSIC_COLOR,
      defaultColorRest: MUSIC_COLOR,
      defaultColorLabel: MUSIC_COLOR,
      coloringEnabled: true,
      colorStemsLikeNoteheads: true,
    })
      .then((osmd) => {
        if (cancelled || !rhythm) return;
        // Tiết tấu: khung hẹp (điện thoại xoay ngang) mà OSMD xuống dòng → thu nhỏ tới khi vừa số dòng cho phép.
        const maxLines = window.matchMedia('(max-width: 640px) and (orientation: portrait)').matches ? 2 : 1;
        for (let z = zoom * 0.85, i = 0; i < 4 && (osmd.GraphicSheet.MusicPages[0]?.MusicSystems.length ?? 1) > maxLines; z *= 0.85, i++) {
          osmd.Zoom = z;
          osmd.render();
        }
      })
      .then(() => {
        if (cancelled) return;
        el.replaceChildren(...tmp.childNodes);
        setState('ready');
        setVersion((v) => v + 1);
      })
      .catch(() => !cancelled && setState('error'))
      .finally(() => tmp.remove());
    return () => {
      cancelled = true;
    };
  }, [xml, zoom, rhythm]);

  // Tô màu nốt tiết tấu thẳng trên SVG (không vẽ lại OSMD giữa lúc người học đang gõ → không làm trễ phím bấm).
  useEffect(() => {
    const el = host.current;
    if (!el || !rhythm) return;
    const groups = el.querySelectorAll<SVGGElement>('g.vf-stavenote');
    let k = 0;
    rhythm.durations.forEach((d, i) => {
      const g = groups[i];
      const mark = d > 0 ? (marks?.[k++] ?? null) : null;
      if (!g) return;
      if (mark) g.setAttribute('data-mark', mark);
      else g.removeAttribute('data-mark');
    });
  }, [marks, version, rhythm]);

  return (
    <div className={`staff-prompt${rhythm ? ' rhythm' : ''}`} data-state={state}>
      <div ref={host} className="staff-host" />
      {state === 'error' && <div className="staff-msg">{t('Không vẽ được khuông nhạc')}</div>}
    </div>
  );
}
