import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { t } from '../../i18n';
import { RollController, type RollProps, type RollTool } from './rollController';
import type { RollLayout, RollView } from './pianoRollMath';
import './pianoRoll.css';

export type { RollTool };

/**
 * Hợp đồng props (xem rollController.ts → RollProps để biết chi tiết từng trường):
 * composition, partId, showOtherParts, selection, tool, snap, noteLength, getPlayheadTick, followPlayhead,
 * scaleHighlight?, lanes, loopRange? (tuỳ chọn, thêm ngoài hợp đồng gốc: vùng A–B đang đặt, để vẽ trên thước),
 * onCommand, onSelect, onPreview (velocity 0..1), onSeek, onLoopChange?, onBarMenu? (chuột phải / nhấn giữ trên thước
 * → sửa dấu lặp của ô), barProblems? (ô có cảnh báo dấu lặp). Dấu lặp (composition.bars) vẽ trên thước + tô vùng lặp.
 */
export interface PianoRollProps extends RollProps {
  ref?: Ref<PianoRollHandle>;
  className?: string;
}

/** Điều khiển từ màn hình cha (React 19: truyền qua prop `ref`). */
export interface PianoRollHandle {
  /** Đưa focus bàn phím vào roll (để Delete / mũi tên… tác dụng). */
  focus(): void;
  /** Cuộn để `tick` nằm ở mép trái; `midi` (tuỳ chọn) nằm giữa theo chiều dọc. */
  scrollTo(tick: number, midi?: number): void;
  /** Toạ độ nốt (px CSS so với góc trái trên của roll) — vd. đặt ô gõ lời; null nếu nốt không thuộc bè đang sửa. */
  noteRect(noteId: string): { x: number; y: number; w: number; h: number } | null;
  /** Bố cục + khung nhìn hiện tại (tick ↔ px: x = layout.grid.x + (tick − view.scrollTick) · view.pxPerTick). */
  geometry(): { layout: RollLayout; view: RollView; rowOfMidi: (midi: number) => number } | null;
  /** Chẩn đoán: vẽ lại toàn bộ `n` lần, trả số ms trung bình mỗi lần. */
  benchmark(n?: number): number;
}

/**
 * Piano roll (Canvas 2D): trục ngang = thời gian theo ô nhịp / phách, trục dọc = phím (bè trống: tên trống GM).
 * Vẽ bằng rAF trong RollController, không re-render React khi kéo / phát. Phím tắt khi roll có focus:
 * Delete/Backspace, Ctrl+A, Ctrl+D, Esc, mũi tên (± nửa cung / ô lưới), Shift+mũi tên (± quãng 8 / ô nhịp) —
 * các phím này bị preventDefault + stopPropagation; Ctrl+Z/Y/C/V để màn hình cha xử lý.
 */
export function PianoRoll({ ref, className, ...props }: PianoRollProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctlRef = useRef<RollController | null>(null);
  const propsRef = useRef<RollProps>(props);
  propsRef.current = props;

  useEffect(() => {
    const ctl = new RollController(canvasRef.current!, propsRef.current);
    ctlRef.current = ctl;
    return () => {
      ctl.destroy();
      ctlRef.current = null;
    };
  }, []);

  // Mỗi lần render: đưa props mới cho controller (rẻ — chỉ so tham chiếu và đánh dấu cần vẽ lại).
  useEffect(() => {
    ctlRef.current?.setProps(props);
  });

  useImperativeHandle(
    ref,
    () => ({
      focus: () => canvasRef.current?.focus({ preventScroll: true }),
      scrollTo: (tick, midi) => ctlRef.current?.scrollTo(tick, midi),
      noteRect: (id) => ctlRef.current?.noteRect(id) ?? null,
      geometry: () => ctlRef.current?.geometry() ?? null,
      benchmark: (n) => ctlRef.current?.benchmark(n) ?? 0,
    }),
    [],
  );

  return (
    <div className={className ? `piano-roll ${className}` : 'piano-roll'}>
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label={t('Piano roll: lăn chuột để cuộn dọc, Shift+lăn để cuộn ngang, Ctrl+lăn để thu phóng')}
      />
    </div>
  );
}
