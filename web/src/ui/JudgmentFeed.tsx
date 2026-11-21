import { useEffect, useState } from 'react';
import type { PracticeController, JudgmentEvent } from '../practice/PracticeController';
import { noteName } from './format';
import { t } from '../i18n';

const MAX_ITEMS = 4;
const SHOW_MS = 1400;

interface Item {
  id: number;
  text: string;
  kind: 'ok' | 'timing' | 'bad' | 'miss';
}

function describe(e: JudgmentEvent, wait: boolean): Item {
  const ms = Math.round(Math.abs(e.offset) * 1000);
  switch (e.judgment) {
    case 'perfect':
      return { id: e.id, kind: 'ok', text: wait ? t('Đúng {n}', { n: noteName(e.midi) }) : 'Perfect' };
    case 'good':
      return { id: e.id, kind: 'ok', text: t('Tốt') };
    case 'early':
      return { id: e.id, kind: 'timing', text: t('Sớm {ms}ms', { ms }) };
    case 'late':
      return { id: e.id, kind: 'timing', text: t('Muộn {ms}ms', { ms }) };
    case 'wrong':
      return { id: e.id, kind: 'bad', text: t('Sai {n}', { n: noteName(e.midi) }) };
    case 'miss':
      return { id: e.id, kind: 'miss', text: t('Lỡ {n}', { n: noteName(e.midi) }) };
  }
}

/** Vài kết quả chấm gần nhất, nổi ngắn dưới HUD rồi mờ đi. */
export function JudgmentFeed({ controller }: { controller: PracticeController }) {
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    const timers = new Set<number>();
    const off = controller.onResult((e) => {
      const item = describe(e, controller.mode === 'wait');
      setItems((list) => [...list, item].slice(-MAX_ITEMS));
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        setItems((list) => list.filter((i) => i.id !== item.id));
      }, SHOW_MS);
      timers.add(timer);
    });
    return () => {
      off();
      for (const t of timers) window.clearTimeout(t);
    };
  }, [controller]);

  // Rời chế độ luyện → xoá ngay.
  useEffect(() => controller.onChange(() => !controller.active && setItems([])), [controller]);

  if (!items.length) return null;
  return (
    <div className="judgments" aria-live="polite">
      {items.map((i) => (
        <div key={i.id} className={`judgment ${i.kind}`}>
          {i.text}
        </div>
      ))}
    </div>
  );
}
