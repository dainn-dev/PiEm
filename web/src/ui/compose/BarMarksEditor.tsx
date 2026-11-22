// Trình sửa dấu lặp của MỘT ô nhịp (popover): |: , :| + số lượt, khung volta (lượt "1" / "1, 2"), kết khung, Segno,
// Coda, nhảy cuối ô (D.C. / D.S.), To Coda, Fine, xoá dấu ô. Mở bằng chuột phải / nhấn giữ trên thước của piano roll
// hoặc mục "Dấu lặp…" (ô ở con trỏ). Mỗi thay đổi là một lệnh (hoàn tác được); cảnh báo cấu trúc lấy từ thứ tự phát
// (problems của Rust) + vài kiểm tra nhanh. Bài chỉ-xem không mở được (ComposeScreen không truyền onBarMenu).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ComposeController, ComposeSnapshot } from '../../compose/ComposeController';
import { barAt, barLayout, MAX_REPEAT_TIMES, measureIndexAt, type BarPatch, type MeasureInfo } from '../../compose/model';
import type { Composition } from '../../compose/types';
import { t } from '../../i18n';
import { Btn } from './common';

export interface BarEditTarget {
  /** Tick bất kỳ trong ô cần sửa (thường là đầu ô). */
  tick: number;
  /** Toạ độ màn hình để đặt popover (thiếu → giữa phía trên màn hình). */
  x?: number;
  y?: number;
}

const TIMES = Array.from({ length: 9 }, (_, i) => i + 2); // 2..10

/** "1, 2" → [1, 2]; null nếu không đọc được (số nguyên 1..MAX_REPEAT_TIMES, phân cách bằng dấu phẩy / khoảng trắng). */
export function parseEndingNumbers(text: string): number[] | null {
  const parts = text.split(/[\s,;.]+/).filter(Boolean);
  if (!parts.length) return null;
  const nums: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 1 || n > MAX_REPEAT_TIMES) return null;
    if (!nums.includes(n)) nums.push(n);
  }
  return nums.sort((a, b) => a - b);
}

/**
 * Nhóm khung volta liền nhau chứa khung bắt đầu ở `at` có dấu `:|` không (như repeats.rs: khung cuối của nhóm —
 * vd. "2." sau "1. :|" — không cần `:|` riêng; nhóm không có `:|` nào thì khung không bao giờ được chọn đúng).
 */
function voltaGroupHasRepeatEnd(c: Composition, measures: readonly MeasureInfo[], at: number): boolean {
  const ends = barLayout(c, measures).endings;
  const g = ends.findIndex((e) => e.start === at);
  if (g < 0) return true;
  let a = g;
  let b = g;
  while (a > 0 && ends[a - 1].end === ends[a].start) a--;
  while (b + 1 < ends.length && ends[b].end === ends[b + 1].start) b++;
  const s = ends[a].start;
  const e = ends[b].end;
  return !!c.bars?.some((x) => x.repeatEnd && x.tick >= s && x.tick < e);
}

const POP_W = 300;

/**
 * Đặt popover cạnh điểm bấm, không tràn màn hình (điện thoại 400 px: rộng gần hết màn hình). `height` = chiều cao
 * TỰ NHIÊN (chưa bị maxHeight cắt). Vừa phía dưới → dưới; vừa phía trên → trên; không vừa bên nào (màn thấp, vd.
 * 1400×800 bấm ở thước giữa màn) → dùng gần cả chiều cao màn, đè lên điểm bấm, để khỏi phải cuộn trong popover.
 */
function placeAt(target: BarEditTarget, height: number): CSSProperties {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const w = Math.min(POP_W, W - 16);
  if (target.x === undefined || target.y === undefined) return { width: w, left: Math.max(8, (W - w) / 2), top: 64, maxHeight: H - 72 };
  const left = Math.max(8, Math.min(target.x - 12, W - w - 8));
  const below = H - target.y - 12;
  const above = target.y - 12;
  if (height <= below) return { width: w, left, top: target.y + 10, maxHeight: below - 4 };
  if (height <= above) return { width: w, left, bottom: H - target.y + 10, maxHeight: above - 4 };
  return { width: w, left, top: Math.max(8, H - 8 - height), maxHeight: H - 16 };
}

export function BarMarksEditor({
  ctl,
  snap,
  target,
  onClose,
}: {
  ctl: ComposeController;
  snap: ComposeSnapshot;
  target: BarEditTarget;
  onClose: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const c = snap.composition;
  const compiled = snap.compiled;
  const measure = compiled ? compiled.measures[measureIndexAt(compiled.measures, Math.max(0, target.tick))] : undefined;
  const bar = c && measure ? barAt(c, measure.start) : undefined;
  const endingKey = bar?.ending?.join(', ') ?? '';
  const [endingText, setEndingText] = useState(endingKey || '1');
  const [endingBad, setEndingBad] = useState(false);

  // Dấu của ô đổi (hoàn tác, ô khác) → ô nhập khung theo dữ liệu.
  useEffect(() => {
    setEndingText(endingKey || '1');
    setEndingBad(false);
  }, [endingKey, measure?.start]);

  // Bấm ra ngoài / Esc → đóng.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  // Chiều cao tự nhiên = đầu + toàn bộ nội dung thân (scrollHeight không bị maxHeight cắt) + viền.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const head = box.firstElementChild as HTMLElement | null;
    const body = box.lastElementChild as HTMLElement | null;
    const h = (head?.offsetHeight ?? 0) + (body?.scrollHeight ?? 0) + (box.offsetHeight - box.clientHeight);
    if (h && Math.abs(h - height) > 4) setHeight(h);
  });

  if (!c || !compiled || !measure || snap.readOnly) return null;
  const at = measure.start;
  const set = (patch: BarPatch | null) => ctl.setBarMarks(at, patch);

  const applyEnding = (text: string) => {
    const nums = parseEndingNumbers(text);
    setEndingBad(!nums);
    if (nums && bar?.ending?.join(',') !== nums.join(',')) set({ ending: nums });
  };

  // Cảnh báo: problems của thứ tự phát (ô này hoặc cả bài) + kiểm tra nhanh các dấu của ô này.
  const bars = c.bars ?? [];
  const warnings: string[] = compiled.playProblems.filter((p) => p.measure === undefined || p.measure === measure.index).map((p) => p.message);
  if (bar?.jump === 'ds' && !bars.some((b) => b.segno)) warnings.push(t('D.S. cần một mốc Segno (𝄋) ở ô nào đó.'));
  if (bar?.toCoda && !bars.some((b) => b.coda)) warnings.push(t('To Coda cần một mốc Coda (𝄌) ở ô phía sau.'));
  if ((bar?.toCoda || bar?.fine) && !bars.some((b) => b.jump)) warnings.push(t('To Coda / Fine chỉ có hiệu lực sau khi nhảy D.C. / D.S.'));
  if (bar?.ending && !voltaGroupHasRepeatEnd(c, compiled.measures, at))
    warnings.push(t('Khung volta cần một dấu đóng lặp :| ở ô này hoặc phía sau.'));

  const check = (label: string, checked: boolean, onChange: (v: boolean) => void, extra?: ReactNode) => (
    <label className="cmp-check cmp-bar-row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
      {extra}
    </label>
  );

  return (
    <div
      ref={boxRef}
      className="cmp-bar-pop"
      role="dialog"
      aria-label={t('Dấu lặp — ô {n}', { n: measure.index + 1 })}
      data-compose-dialog=""
      style={placeAt(target, height)}
    >
      <div className="cmp-bar-head">
        <span className="cmp-modal-title">{t('Dấu lặp — ô {n}', { n: measure.index + 1 })}</span>
        <button type="button" className="btn tiny" onClick={onClose} aria-label={t('Đóng')} title={t('Đóng (Esc)')}>
          ✕
        </button>
      </div>
      <div className="cmp-bar-body">
        <div className="cmp-bar-group">
          {check(t('Mở lặp |: (đầu ô)'), !!bar?.repeatStart, (v) => set({ repeatStart: v || undefined }))}
          {check(
            t('Đóng lặp :| (cuối ô)'),
            !!bar?.repeatEnd,
            (v) => set({ repeatEnd: v ? (bar?.repeatEnd ?? 2) : undefined }),
            <select
              className="cmp-bar-times"
              value={bar?.repeatEnd ?? 2}
              disabled={!bar?.repeatEnd}
              aria-label={t('Số lượt phát đoạn lặp')}
              title={t('Số lượt phát đoạn lặp')}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => set({ repeatEnd: Number(e.target.value) })}
            >
              {TIMES.map((n) => (
                <option key={n} value={n}>
                  {t('{n} lượt', { n })}
                </option>
              ))}
            </select>,
          )}
        </div>
        <div className="cmp-bar-group">
          {check(
            t('Khung volta'),
            !!bar?.ending,
            (v) => set({ ending: v ? (parseEndingNumbers(endingText) ?? [1]) : undefined }),
            <input
              type="text"
              inputMode="numeric"
              className={`cmp-bar-ending${endingBad ? ' bad' : ''}`}
              value={endingText}
              placeholder="1, 2"
              aria-label={t('Các lượt chơi khung, vd. 1 hoặc 1, 2')}
              title={t('Các lượt chơi khung, vd. 1 hoặc 1, 2')}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setEndingText(e.target.value)}
              onBlur={() => bar?.ending && applyEnding(endingText)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (bar?.ending) applyEnding(endingText);
                else {
                  const nums = parseEndingNumbers(endingText);
                  setEndingBad(!nums);
                  if (nums) set({ ending: nums });
                }
              }}
            />,
          )}
          {endingBad && <p className="cmp-note warn">{t('Nhập số lượt, vd. 1 hoặc 1, 2')}</p>}
          {check(t('Kết khung ở cuối ô này'), !!bar?.endingStop, (v) => set({ endingStop: v || undefined }))}
        </div>
        <div className="cmp-bar-group">
          {check(t('Segno 𝄋 (đầu ô)'), !!bar?.segno, (v) => set({ segno: v || undefined }))}
          {check(t('Coda 𝄌 (đầu ô — đích của To Coda)'), !!bar?.coda, (v) => set({ coda: v || undefined }))}
        </div>
        <div className="cmp-bar-group">
          <label className="cmp-check cmp-bar-row">
            <span>{t('Nhảy ở cuối ô')}</span>
            <select
              value={bar?.jump ?? ''}
              onChange={(e) => set({ jump: e.target.value === 'dc' || e.target.value === 'ds' ? e.target.value : undefined })}
            >
              <option value="">{t('Không')}</option>
              <option value="dc">{t('D.C. (về đầu bài)')}</option>
              <option value="ds">{t('D.S. (về Segno)')}</option>
            </select>
          </label>
          {check(t('To Coda (cuối ô)'), !!bar?.toCoda, (v) => set({ toCoda: v || undefined }))}
          {check(t('Fine (cuối ô)'), !!bar?.fine, (v) => set({ fine: v || undefined }))}
        </div>
        {warnings.length > 0 && (
          <ul className="cmp-bar-warn" aria-live="polite">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        )}
        <div className="cmp-form-actions">
          <Btn className="tiny" onClick={() => set(null)} disabled={!bar}>
            {t('Xoá dấu ô này')}
          </Btn>
          <span className="cmp-bar-spacer" />
          <Btn className="tiny" onClick={onClose}>
            {t('Xong')}
          </Btn>
        </div>
        <p className="cmp-note">{t('Chuột phải / nhấn giữ trên thước thời gian để sửa dấu của ô khác.')}</p>
      </div>
    </div>
  );
}
