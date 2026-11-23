import { useEffect, useRef, useState } from 'react';
import type { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import { measureRect, renderScore, type Rect } from './osmd';
import { ZoomControls } from './OriginalView';
import { t } from '../i18n';

export interface MeasureFocus {
  scoreIndex: number;
  /** Đổi để cuộn lại tới cùng ô nhịp. */
  seq: number;
}

interface ScorePaneProps {
  xml: string;
  title: string;
  focus: MeasureFocus | null;
  /** Bấm vào một ô trên bản nhận dạng → chọn ô đó (vd để AI xem ô). */
  onPick?: (scoreIndex: number) => void;
}

/** Bản nhạc OMR nhận dạng được, vẽ bằng OSMD trên nền giấy (để so với bản gốc bên trái). */
export function ScorePane({ xml, title, focus, onPick }: ScorePaneProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const osmdRef = useRef<OpenSheetMusicDisplay | null>(null);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [rendered, setRendered] = useState(0);
  const [mark, setMark] = useState<Rect | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let timer = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setWidth(el.clientWidth), 120);
    });
    ro.observe(el);
    return () => {
      window.clearTimeout(timer);
      ro.disconnect();
    };
  }, []);

  // Nạp + vẽ lần đầu (đổi xml → vẽ lại từ đầu).
  useEffect(() => {
    const host = hostRef.current;
    if (!host || width <= 0 || osmdRef.current) return;
    let cancelled = false;
    setState('loading');
    renderScore(host, xml, { zoom: zoom * 0.8, drawTitle: false, drawSubtitle: false, drawPartNames: true })
      .then((osmd) => {
        if (cancelled) {
          osmd.clear();
          return;
        }
        osmdRef.current = osmd;
        setState('ready');
        setRendered((n) => n + 1);
      })
      .catch((err) => {
        if (cancelled) return;
        setState('error');
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
    // zoom chỉ đọc lần đầu; đổi zoom/bề ngang do effect dưới.
  }, [xml, width > 0]);

  useEffect(
    () => () => {
      osmdRef.current?.clear();
      osmdRef.current = null;
    },
    [xml],
  );

  // Đổi zoom hoặc bề ngang khung → vẽ lại (OSMD dàn trang theo bề ngang container).
  useEffect(() => {
    const osmd = osmdRef.current;
    if (!osmd || width <= 0) return;
    osmd.Zoom = zoom * 0.8;
    try {
      osmd.render();
      setRendered((n) => n + 1);
    } catch (err) {
      console.warn('OSMD render', err);
    }
  }, [zoom, width]);

  // Đánh dấu và cuộn tới ô nhịp được chọn trong danh sách cảnh báo.
  useEffect(() => {
    const osmd = osmdRef.current;
    const host = hostRef.current;
    const scroller = scrollRef.current;
    if (!osmd || !host || !scroller || !focus) {
      setMark(null);
      return;
    }
    const rect = measureRect(osmd, host, focus.scoreIndex);
    setMark(rect);
    if (rect) {
      const hostTop = host.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      scroller.scrollTo({ top: Math.max(0, hostTop + rect.y - 40), behavior: 'smooth' });
    }
  }, [focus, rendered]);

  return (
    <div className="score-pane">
      <div className="pane-tools">
        <span className="pane-title">
          {t('Bản nhận dạng')} · {title}
        </span>
        <ZoomControls zoom={zoom} onZoom={setZoom} />
      </div>
      <div ref={scrollRef} className="pane-scroll paper-bg">
        {state === 'loading' && <div className="pane-msg">{t('Đang vẽ bản nhạc…')}</div>}
        {state === 'error' && <div className="pane-msg error">{t('Không vẽ được bản nhạc: {e}', { e: error ?? '' })}</div>}
        {/* OSMD tự quản lý con của host → khung đánh dấu nằm ở lớp anh em, cùng gốc toạ độ. */}
        <div
          className={`osmd-wrap${onPick ? ' pickable' : ''}`}
          onClick={(e) => {
            const osmd = osmdRef.current;
            const host = hostRef.current;
            if (!onPick || !osmd || !host) return;
            const box = host.getBoundingClientRect();
            const x = e.clientX - box.left;
            const y = e.clientY - box.top;
            const count = osmd.GraphicSheet?.MeasureList.length ?? 0;
            for (let i = 0; i < count; i++) {
              const r = measureRect(osmd, host, i);
              if (r && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) {
                onPick(i);
                return;
              }
            }
          }}
        >
          <div ref={hostRef} className="osmd-host" />
          {mark && (
            <div
              className="measure-mark"
              style={{ left: mark.x, top: mark.y, width: mark.width, height: mark.height }}
              key={focus?.seq}
            />
          )}
        </div>
      </div>
    </div>
  );
}
