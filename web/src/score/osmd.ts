// Tiện ích quanh OpenSheetMusicDisplay (OSMD): nạp lười (thư viện ~1 MB), vẽ bản nhạc, toạ độ ô nhịp,
// và ScoreFollower — đưa con trỏ OSMD tới đúng vị trí theo thời gian phát của Player.
import type { GraphicalMeasure, IOSMDOptions, OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import type { Hand, Song, SongMeasure } from '../core/song';

type OsmdModule = typeof import('opensheetmusicdisplay');

let modulePromise: Promise<OsmdModule> | null = null;

export function loadOsmd(): Promise<OsmdModule> {
  modulePromise ??= import('opensheetmusicdisplay');
  return modulePromise;
}

/** OSMD vẽ theo đơn vị nội bộ: 1 đơn vị = 10 px ở zoom 1. */
const UNIT_PX = 10;

export interface RenderOptions extends IOSMDOptions {
  zoom?: number;
}

/**
 * Tạo OSMD trong `host`, nạp `xml`, ẩn các part không thuộc `visibleParts` (nếu có) rồi vẽ.
 * Không bật autoResize của OSMD (chỉ nghe resize cửa sổ); nơi gọi tự vẽ lại khi khung đổi rộng.
 */
export async function renderScore(
  host: HTMLElement,
  xml: string,
  { zoom = 1, ...options }: RenderOptions,
  visibleParts?: ReadonlySet<number>,
): Promise<OpenSheetMusicDisplay> {
  const { OpenSheetMusicDisplay } = await loadOsmd();
  const osmd = new OpenSheetMusicDisplay(host, {
    autoResize: false,
    backend: 'svg',
    drawFingerings: true,
    autoGenerateMultipleRestMeasuresFromRestMeasures: false,
    ...options,
  });
  osmd.setLogLevel('warn');
  await osmd.load(xml);
  if (visibleParts) {
    const instruments = osmd.Sheet.Instruments;
    if (instruments.some((_, i) => visibleParts.has(i))) {
      instruments.forEach((inst, i) => (inst.Visible = visibleParts.has(i)));
    }
  }
  osmd.Zoom = zoom;
  osmd.render();
  return osmd;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Khung (px, theo toạ độ của `host`) bao ô nhịp `scoreIndex` trên mọi khuông đang hiện.
 * null nếu ô nhịp không được vẽ.
 */
export function measureRect(osmd: OpenSheetMusicDisplay, host: HTMLElement, scoreIndex: number): Rect | null {
  const row = osmd.GraphicSheet?.MeasureList[scoreIndex];
  const measures = (row ?? []).filter((m): m is GraphicalMeasure => !!m && !!m.PositionAndShape);
  if (measures.length === 0) return null;
  const svg = host.querySelector('svg');
  if (!svg) return null;
  const unit = UNIT_PX * osmd.Zoom;
  // Ô nhịp của khuông trên và khuông dưới cùng hệ; nếu bị ngắt hệ thì lấy hệ của khuông đầu tiên.
  const system = measures[0].ParentMusicSystem;
  const same = measures.filter((m) => m.ParentMusicSystem === system);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const m of same) {
    const p = m.PositionAndShape.AbsolutePosition;
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x + m.PositionAndShape.Size.width);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y + 4); // khuông 5 dòng cao 4 đơn vị
  }
  const svgBox = svg.getBoundingClientRect();
  const hostBox = host.getBoundingClientRect();
  const ox = svgBox.left - hostBox.left;
  const oy = svgBox.top - hostBox.top;
  const pad = 1.5;
  return {
    x: ox + x0 * unit,
    y: oy + (y0 - pad) * unit,
    width: (x1 - x0) * unit,
    height: (y1 - y0 + 2 * pad) * unit,
  };
}

/** Dải dọc (px, theo toạ độ của `host`) của từng hệ khuông (một "dòng" bản nhạc), từ trên xuống. */
export function systemBands(osmd: OpenSheetMusicDisplay, host: HTMLElement): { top: number; bottom: number }[] {
  const svg = host.querySelector('svg');
  if (!svg) return [];
  const unit = UNIT_PX * osmd.Zoom;
  const oy = svg.getBoundingClientRect().top - host.getBoundingClientRect().top;
  const bands: { top: number; bottom: number }[] = [];
  for (const page of osmd.GraphicSheet?.MusicPages ?? []) {
    for (const sys of page.MusicSystems) {
      const ps = sys.PositionAndShape;
      const y = ps.AbsolutePosition.y;
      bands.push({ top: oy + (y + ps.BorderMarginTop) * unit, bottom: oy + (y + ps.BorderMarginBottom) * unit });
    }
  }
  return bands.sort((a, b) => a.top - b.top);
}

/** Chỉ số hệ khuông (theo thứ tự của systemBands) đang chứa con trỏ OSMD; -1 nếu không biết. */
export function cursorSystemIndex(osmd: OpenSheetMusicDisplay): number {
  const idx = osmd.cursor?.iterator?.CurrentMeasureIndex ?? -1;
  const row = osmd.GraphicSheet?.MeasureList[idx];
  // Part bị ẩn (vd. part hát) vẫn có ô nhịp trong hàng nhưng không thuộc hệ khuông nào → bỏ qua.
  const system = row?.find((m) => !!m?.ParentMusicSystem)?.ParentMusicSystem;
  if (!system) return -1;
  const systems = (osmd.GraphicSheet?.MusicPages ?? [])
    .flatMap((p) => p.MusicSystems)
    .sort((a, b) => a.PositionAndShape.AbsolutePosition.y - b.PositionAndShape.AbsolutePosition.y);
  return systems.indexOf(system);
}

/** Ô nhịp theo thứ tự phát chứa thời điểm `time` (binary search trên start). */
export function measureAt(measures: readonly SongMeasure[], time: number): number {
  let lo = 0;
  let hi = measures.length - 1;
  if (hi < 0) return -1;
  if (time < measures[0].start) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measures[mid].start <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

interface Colorable {
  setColor(color: string, options?: object): void;
}

interface Step {
  /** Chỉ số ô nhịp nguồn của OSMD (= SongMeasure.scoreIndex). */
  measure: number;
  /** Vị trí trong ô nhịp, 0..1. */
  frac: number;
}

const MAX_STEPS = 100_000;
const FRAC_EPS = 1e-3;

/**
 * Đồng bộ con trỏ OSMD với thời gian phát.
 *
 * Lúc dựng, đi hết iterator của con trỏ một lượt (moveToNextVisibleVoiceEntry, giống cursor.next()) và ghi lại
 * mỗi bước thuộc ô nhịp nào, ở đâu trong ô (tỉ lệ 0..1). Iterator của OSMD đi theo dấu lặp, nên một ô có thể
 * gặp nhiều lần — chỉ giữ lượt đầu (cùng vị trí trên giấy). Khi đồng bộ: time → ô nhịp phát (song.measures,
 * binary search) → scoreIndex + tỉ lệ trong ô → bước cuối cùng không vượt quá tỉ lệ đó. Tiến tới thì đi tiếp từ
 * bước hiện tại (thường 1 bước), lùi lại (tua, lặp A–B, dấu lặp) thì về đầu rồi đi lại số bước đã biết.
 */
export class ScoreFollower {
  private readonly steps: Step[] = [];
  /** scoreIndex → các bước (lượt đầu) theo thứ tự, frac tăng dần. */
  private readonly byMeasure = new Map<number, number[]>();
  private readonly maxMeasure: number;
  private current = -1;
  private colored: Colorable[] = [];

  constructor(
    private readonly osmd: OpenSheetMusicDisplay,
    private readonly song: Song,
    private readonly opts: { highlight?: Record<Hand, string>; baseColor?: string } = {},
  ) {
    const cursor = osmd.cursor;
    cursor.resetIterator();
    const it = cursor.iterator;
    const seen = new Set<number>();
    let lastMeasure = -1;
    let firstPass = true;
    for (let i = 0; i < MAX_STEPS && !it.EndReached; i++) {
      const m = it.CurrentMeasureIndex;
      if (m !== lastMeasure) {
        // Vào lại một ô đã gặp (dấu lặp) → các bước của lượt này không ghi vào bảng tra.
        lastMeasure = m;
        firstPass = !seen.has(m);
        seen.add(m);
      }
      const dur = it.CurrentMeasure?.Duration?.RealValue ?? 0;
      const rel = it.CurrentRelativeInMeasureTimestamp?.RealValue ?? 0;
      this.steps.push({ measure: m, frac: dur > 0 ? rel / dur : 0 });
      if (firstPass) {
        let list = this.byMeasure.get(m);
        if (!list) this.byMeasure.set(m, (list = []));
        list.push(i);
      }
      it.moveToNextVisibleVoiceEntry(false);
    }
    this.maxMeasure = Math.max(-1, ...this.byMeasure.keys());
    cursor.resetIterator();
    cursor.show();
    this.current = 0;
  }

  get stepCount(): number {
    return this.steps.length;
  }

  /** Ô nhịp (scoreIndex) con trỏ OSMD đang đứng — đọc thẳng từ iterator của OSMD. */
  get cursorMeasure(): number {
    return this.osmd.cursor.iterator.CurrentMeasureIndex;
  }

  /** Ô nhịp trong bản nhạc (scoreIndex) và tỉ lệ trong ô tại thời điểm `time`. */
  locate(time: number): { playIndex: number; scoreIndex: number; frac: number } | null {
    const measures = this.song.measures;
    if (!measures?.length) return null;
    const i = measureAt(measures, time);
    const m = measures[i];
    const len = m.end - m.start;
    const frac = len > 0 ? Math.min(1, Math.max(0, (time - m.start) / len)) : 0;
    return { playIndex: i, scoreIndex: m.scoreIndex, frac };
  }

  /** Bước con trỏ ứng với `time`, -1 nếu không xác định được. */
  stepAt(time: number): number {
    const loc = this.locate(time);
    if (!loc) return -1;
    // Ô nhịp không có bước nào (OSMD không đọc được ô đó) → bước cuối của ô gần nhất phía trước.
    for (let s = Math.min(loc.scoreIndex, this.maxMeasure); s >= 0; s--) {
      const list = this.byMeasure.get(s);
      if (!list?.length) continue;
      if (s !== loc.scoreIndex) return list[list.length - 1];
      let best = list[0];
      for (const step of list) {
        if (this.steps[step].frac <= loc.frac + FRAC_EPS) best = step;
        else break;
      }
      return best;
    }
    return this.byMeasure.get(0)?.[0] ?? -1;
  }

  /** Đưa con trỏ tới thời điểm `time`. Trả về true nếu con trỏ đã dời (cần cuộn theo). */
  sync(time: number): boolean {
    const target = this.stepAt(time);
    if (target < 0 || target === this.current) return false;
    this.moveTo(target);
    return true;
  }

  /** Vẽ lại con trỏ ở vị trí hiện tại (sau khi OSMD render lại). */
  refresh(): void {
    const target = this.current;
    this.current = -1;
    this.osmd.cursor.show();
    this.moveTo(Math.max(0, target));
  }

  get cursorElement(): HTMLElement | null {
    return this.osmd.cursor.cursorElement ?? null;
  }

  dispose(): void {
    this.uncolor();
    this.osmd.cursor.hide();
  }

  private moveTo(target: number): void {
    const cursor = this.osmd.cursor;
    let from = this.current;
    if (from < 0 || target < from) {
      cursor.resetIterator();
      from = 0;
    }
    const it = cursor.iterator;
    for (let i = from; i < target && !it.EndReached; i++) it.moveToNextVisibleVoiceEntry(false);
    this.current = target;
    cursor.update();
    this.colorNotes();
  }

  /** Tô màu đầu nốt dưới con trỏ theo tay (khuông trên = phải, khuông dưới = trái), giống màu phím 3D. */
  private colorNotes(): void {
    const { highlight, baseColor } = this.opts;
    if (!highlight || !baseColor) return;
    this.uncolor();
    let gnotes;
    try {
      gnotes = this.osmd.cursor.GNotesUnderCursor();
    } catch {
      return;
    }
    for (const g of gnotes) {
      const note = g as unknown as Colorable & { sourceNote?: { ParentStaff?: { ParentInstrument?: { Staves: unknown[] } } } };
      if (typeof note.setColor !== 'function') continue;
      const staff = note.sourceNote?.ParentStaff;
      const idx = staff?.ParentInstrument?.Staves.indexOf(staff) ?? 0;
      try {
        note.setColor(highlight[idx >= 1 ? 'L' : 'R'], NOTE_ONLY);
        this.colored.push(note);
      } catch {
        // Nốt không có SVG (ẩn) — bỏ qua.
      }
    }
  }

  private uncolor(): void {
    const base = this.opts.baseColor;
    if (base) {
      for (const note of this.colored) {
        try {
          note.setColor(base, NOTE_ONLY);
        } catch {
          // đã bị vẽ lại
        }
      }
    }
    this.colored = [];
  }
}

const NOTE_ONLY = {
  applyToNoteheads: true,
  applyToStem: false,
  applyToBeams: false,
  applyToFlag: false,
  applyToModifiers: false,
  applyToLedgerLines: false,
  applyToTies: false,
  applyToSlurs: false,
  applyToLyrics: false,
};
