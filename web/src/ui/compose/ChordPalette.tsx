// Bảng hợp âm theo bậc (I–vii° theo giọng tại con trỏ): bấm là chèn hợp âm theo mẫu đệm (khối / rải / Alberti /
// waltz / bass + hợp âm) vào bè + khuông đã chọn, phủ 1–4 ô từ ô con trỏ, con trỏ nhảy sang ô kế tiếp. Bè trống: mẫu
// trống có sẵn. Nhận hợp âm từ nốt đang chọn → ghi ký hiệu lên khuông.
import { useMemo, useState } from 'react';
import type { ComposeController, ComposeSnapshot } from '../../compose/ComposeController';
import { keyAt } from '../../compose/model';
import { ACCOMP_PATTERNS, diatonicChords, DRUM_STYLES, type AccompPattern, type DrumStyle } from '../../compose/harmony';
import { t } from '../../i18n';
import { Btn, keyName } from './common';

const PATTERN_KEY = 'piem.compose.chord';

interface ChordPrefs {
  pattern: AccompPattern;
  seventh: boolean;
  measures: number;
  staff: 1 | 2;
  symbol: boolean;
  drumMeasures: number;
}

function loadPrefs(): ChordPrefs {
  const d: ChordPrefs = { pattern: 'block', seventh: false, measures: 1, staff: 2, symbol: true, drumMeasures: 4 };
  try {
    return { ...d, ...(JSON.parse(localStorage.getItem(PATTERN_KEY) ?? '{}') as Partial<ChordPrefs>) };
  } catch {
    return d;
  }
}

export function ChordPalette({ ctl, snap, onClose }: { ctl: ComposeController; snap: ComposeSnapshot; onClose: () => void }) {
  const [prefs, setPrefsState] = useState(loadPrefs);
  const setPrefs = (patch: Partial<ChordPrefs>) =>
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(PATTERN_KEY, JSON.stringify(next));
      } catch {
        // bỏ qua
      }
      return next;
    });
  const c = snap.composition;
  const tick = snap.cursorMeasure?.start ?? 0;
  const key = c ? keyAt(c, tick) : { fifths: 0, mode: 'major' as const };
  const chords = useMemo(() => diatonicChords(key, { seventh: prefs.seventh }), [key.fifths, key.mode, prefs.seventh]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!c) return null;
  const melodic = c.parts.filter((p) => p.instrument !== 'drums');
  const drums = c.parts.filter((p) => p.instrument === 'drums');
  const current = snap.part;
  const target = current && current.instrument !== 'drums' ? current : melodic[0];
  const drumTarget = current?.instrument === 'drums' ? current : drums[0];
  const [targetId, setTargetId] = [target?.id ?? '', (id: string) => ctl.setPart(id)];
  const targetPart = c.parts.find((p) => p.id === targetId);

  return (
    <aside className="cmp-side cmp-chords" aria-label={t('Bảng hợp âm')}>
      <div className="cmp-side-head">
        <span className="cmp-side-title">{t('Hợp âm')}</span>
        <span className="cmp-side-sub">
          {keyName(key.fifths, key.mode)} · {t('ô {n}', { n: (snap.cursorMeasure?.index ?? 0) + 1 })}
        </span>
        <button type="button" className="btn tiny" onClick={onClose} aria-label={t('Đóng')}>
          ✕
        </button>
      </div>
      {targetPart && (
        <>
          <div className="cmp-chord-grid">
            {chords.map((ch) => (
              <button
                key={ch.degree}
                type="button"
                className="btn cmp-chord"
                title={t('Chèn {c} vào {p}', { c: ch.symbol, p: targetPart.name })}
                onClick={(e) => {
                  e.currentTarget.blur();
                  ctl.insertChord(ch, prefs.pattern, { partId: targetPart.id, staff: prefs.staff, measures: prefs.measures, symbol: prefs.symbol });
                }}
              >
                <span className="cmp-chord-roman">{ch.roman}</span>
                <span className="cmp-chord-symbol">{ch.symbol}</span>
              </button>
            ))}
          </div>
          <div className="cmp-form compact">
            <label>
              <span>{t('Vào bè')}</span>
              <select value={targetPart.id} onChange={(e) => setTargetId(e.target.value)}>
                {melodic.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {targetPart.staves === 2 && (
              <label>
                <span>{t('Khuông')}</span>
                <select value={prefs.staff} onChange={(e) => setPrefs({ staff: Number(e.target.value) as 1 | 2 })}>
                  <option value={2}>{t('Tay trái')}</option>
                  <option value={1}>{t('Tay phải')}</option>
                </select>
              </label>
            )}
            <label>
              <span>{t('Mẫu đệm')}</span>
              <select value={prefs.pattern} onChange={(e) => setPrefs({ pattern: e.target.value as AccompPattern })}>
                {ACCOMP_PATTERNS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {t(p.name)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{t('Độ dài')}</span>
              <select value={prefs.measures} onChange={(e) => setPrefs({ measures: Number(e.target.value) })}>
                {[1, 2, 4].map((n) => (
                  <option key={n} value={n}>
                    {t('{n} ô', { n })}
                  </option>
                ))}
              </select>
            </label>
            <label className="cmp-check">
              <input type="checkbox" checked={prefs.seventh} onChange={(e) => setPrefs({ seventh: e.target.checked })} /> {t('Hợp âm 7')}
            </label>
            <label className="cmp-check">
              <input type="checkbox" checked={prefs.symbol} onChange={(e) => setPrefs({ symbol: e.target.checked })} /> {t('Ghi ký hiệu hợp âm')}
            </label>
          </div>
          <Btn
            className="tiny"
            disabled={!snap.selection.size}
            title={t('Đoán hợp âm từ các nốt đang chọn và ghi ký hiệu lên khuông')}
            onClick={() => {
              if (!ctl.detectChordFromSelection()) window.alert(t('Không nhận ra hợp âm từ các nốt đang chọn'));
            }}
          >
            {t('Nhận hợp âm từ nốt chọn')}
          </Btn>
        </>
      )}
      <div className="cmp-side-section">
        <div className="cmp-side-title small">{t('Mẫu trống')}</div>
        {drumTarget ? (
          <>
            <div className="cmp-chip-row">
              {(Object.keys(DRUM_STYLES) as DrumStyle[]).map((s) => (
                <Btn key={s} className="tiny" onClick={() => ctl.insertDrums(s, drumTarget.id, prefs.drumMeasures)}>
                  {t(DRUM_STYLES[s].name)}
                </Btn>
              ))}
            </div>
            <label className="cmp-inline">
              <span>{t('Phủ')}</span>
              <select value={prefs.drumMeasures} onChange={(e) => setPrefs({ drumMeasures: Number(e.target.value) })}>
                {[1, 2, 4, 8, 16].map((n) => (
                  <option key={n} value={n}>
                    {t('{n} ô', { n })}
                  </option>
                ))}
              </select>
              <span className="cmp-side-sub">→ {drumTarget.name}</span>
            </label>
          </>
        ) : (
          <Btn className="tiny" onClick={() => ctl.addPart('drums')}>
            + {t('Thêm bè trống')}
          </Btn>
        )}
      </div>
    </aside>
  );
}
