// Bảng bản nhạc của chế độ Sáng tác (phím N): MusicXML dựng từ bài (compositionToMusicXml), vẽ lại khi dừng sửa 300 ms
// — vẽ vào khung ẩn rồi mới đổi để không nhấp nháy. Tổng phổ hoặc chỉ bè đang sửa; có lời. Con trỏ chạy theo Player.
// Bấm vào khuông: tra ô nhịp + vị trí trong ô → chọn các nốt của bè đang sửa ở thời điểm gần nhất (và tua tới đó).
// Sửa thẳng trên khuông (E8): bấm giữ nốt rồi kéo lên / xuống → dời các nốt đã chọn theo bậc của hoá biểu (mỗi bậc =
// nửa khoảng cách dòng kẻ); thả tay mới áp dụng (một bước hoàn tác). Kéo dưới 6 px coi như bấm.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type Ref } from 'react';
import type { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import type { Song } from '../../core/song';
import type { ComposeController } from '../../compose/ComposeController';
import { compositionToMusicXml } from '../../core/compose';
import { withParts } from '../../compose/export';
import { measureRect, renderScore, ScoreFollower } from '../../score/osmd';
import { effectiveTheme, handCss, musicInk, useAppearance } from '../../appearance';
import { t } from '../../i18n';
import { Btn, useCompose } from './common';

/** Màu tay theo Cài đặt → Giao diện (đọc lúc tô). */
const HAND_COLOR: Record<'L' | 'R', string> = { get L() { return handCss('L'); }, get R() { return handCss('R'); } };
const REDRAW_MS = 300;
const SYNC_MS = 50;
const SCOPE_KEY = 'piem.compose.sheetScope';

interface ComposeSheetProps {
  ctl: ComposeController;
  onClose: () => void;
  panelRef?: Ref<HTMLDivElement>;
}

export function ComposeSheet({ ctl, onClose, panelRef }: ComposeSheetProps) {
  const snap = useCompose(ctl);
  // Đổi theme sáng / tối → vẽ lại với màu nốt hợp nền.
  const theme = effectiveTheme(useAppearance()) === 'light';
  const scrollRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const osmdRef = useRef<{ osmd: OpenSheetMusicDisplay; box: HTMLDivElement; follower: ScoreFollower | null; song: Song | null } | null>(null);
  const [scope, setScopeState] = useState<'all' | 'part'>(() => {
    try {
      return localStorage.getItem(SCOPE_KEY) === 'part' ? 'part' : 'all';
    } catch {
      return 'all';
    }
  });
  const setScope = (s: 'all' | 'part') => {
    setScopeState(s);
    try {
      localStorage.setItem(SCOPE_KEY, s);
    } catch {
      // bỏ qua
    }
  };
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [size, setSize] = useState<'small' | 'large'>('small');
  const c = snap.composition;
  const partKey = scope === 'part' ? snap.partId : '';

  // Vẽ lại khi bài / phạm vi đổi (dừng tay 300 ms).
  useEffect(() => {
    const outer = hostRef.current;
    if (!c || !outer) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const started = performance.now();
      try {
        const xml = await compositionToMusicXml(withParts(c, partKey ? [partKey] : undefined));
        if (cancelled) return;
        const box = document.createElement('div');
        box.className = 'cmp-sheet-box pending';
        outer.appendChild(box);
        const osmd = await renderScore(box, xml, {
          zoom: 0.62,
          drawingParameters: 'compacttight',
          drawTitle: false,
          drawSubtitle: false,
          drawComposer: false,
          drawLyricist: false,
          drawCredits: false,
          drawPartNames: !partKey && c.parts.length > 1,
          drawPartAbbreviations: false,
          drawMeasureNumbers: true,
          drawLyrics: true,
          defaultColorMusic: musicInk(),
          defaultColorNotehead: musicInk(),
          defaultColorStem: musicInk(),
          defaultColorRest: musicInk(),
          defaultColorLabel: musicInk(),
          defaultColorTitle: musicInk(),
          cursorsOptions: [{ type: 0, color: '#38bdf8', alpha: 0.22, follow: false }],
        });
        if (cancelled) {
          osmd.clear();
          box.remove();
          return;
        }
        // Đổi khung: giữ vị trí cuộn.
        const sc = scrollRef.current;
        const top = sc?.scrollTop ?? 0;
        const prev = osmdRef.current;
        prev?.follower?.dispose();
        prev?.osmd.clear();
        prev?.box.remove();
        box.classList.remove('pending');
        const song = ctl.deps.player.song;
        osmdRef.current = { osmd, box, follower: makeFollower(osmd, song, ctl.deps.player.time), song };
        if (sc) sc.scrollTop = top;
        outer.dataset.renderMs = String(Math.round(performance.now() - started));
        setState('ready');
      } catch (err) {
        if (cancelled) return;
        console.error('ComposeSheet', err);
        setState('error');
        setError(err instanceof Error ? err.message : String(err));
      }
    }, osmdRef.current ? REDRAW_MS : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [c, partKey, ctl, theme]);

  // Gỡ bản vẽ khi đóng bảng.
  useEffect(
    () => () => {
      const cur = osmdRef.current;
      cur?.follower?.dispose();
      cur?.osmd.clear();
      cur?.box.remove();
      osmdRef.current = null;
    },
    [],
  );

  // Con trỏ theo vị trí phát (~20 lần/giây), cuộn dọc để thấy con trỏ.
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < SYNC_MS) return;
      last = now;
      const cur = osmdRef.current;
      // Song của Player đổi mà bản nhạc chưa vẽ lại (vd. thứ tự phát dấu lặp có sau khi WASM nạp xong) → dựng lại con trỏ.
      if (cur && cur.song !== ctl.deps.player.song) {
        cur.follower?.dispose();
        cur.song = ctl.deps.player.song;
        cur.follower = makeFollower(cur.osmd, cur.song, ctl.deps.player.time);
      }
      const f = cur?.follower;
      const sc = scrollRef.current;
      if (!f || !sc) return;
      if (f.sync(ctl.deps.player.time)) {
        const el = f.cursorElement;
        if (!el || el.style.display === 'none') return;
        const r = el.getBoundingClientRect();
        const s = sc.getBoundingClientRect();
        const y = r.top - s.top + sc.scrollTop;
        if (y < sc.scrollTop + 4 || y + r.height > sc.scrollTop + sc.clientHeight - 4) sc.scrollTo({ top: Math.max(0, y - 6) });
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [ctl]);

  /** Chọn nốt của bè đang sửa gần điểm bấm (và tua tới đó); trả true nếu đã chọn được nốt. */
  const selectAt = (clientX: number, clientY: number): boolean => {
    const cur = osmdRef.current;
    const compiled = ctl.getSnapshot().compiled;
    if (!cur || !compiled) return false;
    const box = cur.box.getBoundingClientRect();
    const x = clientX - box.left;
    const y = clientY - box.top;
    const count = cur.osmd.GraphicSheet?.MeasureList.length ?? 0;
    for (let i = 0; i < count; i++) {
      const r = measureRect(cur.osmd, cur.box, i);
      if (!r || x < r.x || x > r.x + r.width || y < r.y || y > r.y + r.height) continue;
      const m = compiled.measures[i];
      if (!m) return false;
      const off = clickOffset(cur.osmd, cur.box, i, clientX);
      const tick = m.start + (off ?? Math.min(1, Math.max(0, (x - r.x) / Math.max(1, r.width))) * (m.end - m.start));
      const part = ctl.getSnapshot().part;
      const inMeasure = part?.notes.filter((n) => n.tick >= m.start && n.tick < m.end) ?? [];
      if (!inMeasure.length) {
        ctl.seekTick(m.start);
        ctl.clearSelection();
        return false;
      }
      let best = inMeasure[0].tick;
      for (const n of inMeasure) if (Math.abs(n.tick - tick) < Math.abs(best - tick)) best = n.tick;
      ctl.select(new Set(inMeasure.filter((n) => n.tick === best).map((n) => n.id)));
      ctl.seekTick(best);
      return true;
    }
    return false;
  };

  // Kéo nốt trên khuông: số bậc theo khoảng kéo dọc (OSMD: 1 đơn vị = 10 px × zoom = khoảng cách hai dòng kẻ).
  const drag = useRef<{ id: number; y: number; steps: number } | null>(null);
  const [dragLabel, setDragLabel] = useState<{ steps: number; x: number; y: number } | null>(null);
  const DEAD_PX = 6;
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const picked = selectAt(e.clientX, e.clientY);
    if (!picked || ctl.getSnapshot().readOnly) return;
    drag.current = { id: e.pointerId, y: e.clientY, steps: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const cur = osmdRef.current;
    if (!d || !cur || e.pointerId !== d.id) return;
    const dy = d.y - e.clientY;
    const step = 5 * cur.osmd.Zoom;
    d.steps = Math.abs(dy) < DEAD_PX ? 0 : Math.round(dy / step);
    setDragLabel(d.steps ? { steps: d.steps, x: e.clientX, y: e.clientY } : null);
  };
  const endDrag = (apply: boolean) => {
    const d = drag.current;
    drag.current = null;
    setDragLabel(null);
    if (apply && d?.steps) ctl.transpose(d.steps, true, 'selection');
  };

  return (
    <section ref={panelRef} className={`sheet-panel cmp-sheet ${size}`} aria-label={t('Bản nhạc')}>
      <div className="sheet-head cmp-sheet-head">
        <span className="sheet-title">{t('Bản nhạc')}</span>
        <div className="seg cmp-seg" role="group" aria-label={t('Hiện bè')}>
          <button type="button" className={`seg-btn${scope === 'all' ? ' active' : ''}`} onClick={(e) => (e.currentTarget.blur(), setScope('all'))}>
            {t('Tổng phổ')}
          </button>
          <button type="button" className={`seg-btn${scope === 'part' ? ' active' : ''}`} onClick={(e) => (e.currentTarget.blur(), setScope('part'))}>
            {t('Bè đang sửa')}
          </button>
        </div>
        <span className="sheet-legend">{t('bấm nốt để chọn · kéo lên / xuống để dời bậc')}</span>
        <span className="sheet-spacer" />
        <Btn className="tiny" title={size === 'small' ? t('Mở rộng bảng') : t('Thu gọn bảng')} onClick={() => setSize(size === 'small' ? 'large' : 'small')}>
          {size === 'small' ? '⤢' : '⤡'}
        </Btn>
        <Btn className="tiny" title={t('Ẩn bản nhạc (N)')} onClick={onClose}>
          ✕
        </Btn>
      </div>
      <div
        ref={scrollRef}
        className="sheet-scroll cmp-sheet-scroll"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => endDrag(true)}
        onPointerCancel={() => endDrag(false)}
      >
        {dragLabel && (
          <div className="cmp-sheet-drag" style={{ left: dragLabel.x + 14, top: dragLabel.y - 28 }}>
            {t('{n} bậc', { n: dragLabel.steps > 0 ? `+${dragLabel.steps}` : `−${-dragLabel.steps}` })}
          </div>
        )}
        {state === 'loading' && <div className="sheet-msg">{t('Đang vẽ bản nhạc…')}</div>}
        {state === 'error' && <div className="sheet-msg error">{t('Không vẽ được bản nhạc: {e}', { e: error })}</div>}
        <div ref={hostRef} className="osmd-host cmp-sheet-host" />
      </div>
    </section>
  );
}

/** Con trỏ bản nhạc theo Song (Song.measures: thứ tự phát, scoreIndex = ô viết → nhảy về đúng khi lặp). */
function makeFollower(osmd: OpenSheetMusicDisplay, song: Song | null, time: number): ScoreFollower | null {
  try {
    const f = song?.measures?.length ? new ScoreFollower(osmd, song, { highlight: HAND_COLOR, baseColor: musicInk() }) : null;
    f?.sync(time);
    return f;
  } catch (err) {
    console.warn('ComposeSheet follower', err);
    return null;
  }
}

interface StaffEntryLike {
  relInMeasureTimestamp?: { RealValue: number };
  PositionAndShape?: { AbsolutePosition: { x: number } };
}

/**
 * Vị trí (tick tính từ đầu ô) của cột nốt gần điểm bấm nhất theo chiều ngang trong ô `index` của bản vẽ OSMD
 * (relInMeasureTimestamp tính bằng nốt tròn = 1920 tick). null nếu không đọc được.
 */
function clickOffset(osmd: OpenSheetMusicDisplay, box: HTMLElement, index: number, clientX: number): number | null {
  try {
    const row = osmd.GraphicSheet?.MeasureList[index] ?? [];
    const svg = box.querySelector('svg');
    if (!svg) return null;
    const unit = 10 * osmd.Zoom;
    const ox = svg.getBoundingClientRect().left;
    let best: { d: number; ts: number } | null = null;
    for (const gm of row) {
      const entries = (gm as unknown as { staffEntries?: StaffEntryLike[] } | undefined)?.staffEntries ?? [];
      for (const se of entries) {
        const ts = se.relInMeasureTimestamp?.RealValue;
        const ex = se.PositionAndShape?.AbsolutePosition.x;
        if (ts === undefined || ex === undefined) continue;
        const d = Math.abs(ox + ex * unit - clientX);
        if (!best || d < best.d) best = { d, ts };
      }
    }
    return best ? best.ts * 1920 : null;
  } catch {
    return null;
  }
}
