// Hộp thoại của chế độ Sáng tác: Lượng tử hoá, Dịch giọng, Giọng / nhịp / tempo tại con trỏ (+ tên bài, tác giả),
// Đoạn (thêm / đổi tên / xoá / nhảy tới / lặp đoạn).
import { useState } from 'react';
import type { ComposeController, ComposeSnapshot } from '../../compose/ComposeController';
import { gridTicks } from '../../compose/model';
import { setComposer } from '../../compose/commands';
import { t } from '../../i18n';
import { Btn, keyName, Modal } from './common';

export const GRID_DIVISIONS = [1, 2, 4, 8, 16, 32] as const;
export const divisionLabel = (d: number): string => (d === 1 ? '1' : `1/${d}`);

// ───────── Lượng tử hoá ─────────

export function QuantizeDialog({ ctl, snap, onClose }: { ctl: ComposeController; snap: ComposeSnapshot; onClose: () => void }) {
  const [division, setDivision] = useState(snap.grid.division || 16);
  const [triplet, setTriplet] = useState(snap.grid.triplet);
  const [strength, setStrength] = useState(100);
  const [ends, setEnds] = useState(false);
  const [scope, setScope] = useState<'selection' | 'part'>(snap.selection.size ? 'selection' : 'part');
  const opts = () => ({ grid: gridTicks(division, triplet), strength: strength / 100, ends });
  return (
    <Modal title={t('Lượng tử hoá')} onClose={onClose}>
      <div className="cmp-form">
        <label>
          <span>{t('Lưới')}</span>
          <select value={division} onChange={(e) => setDivision(Number(e.target.value))}>
            {GRID_DIVISIONS.map((d) => (
              <option key={d} value={d}>
                {divisionLabel(d)}
              </option>
            ))}
          </select>
          <label className="cmp-check">
            <input type="checkbox" checked={triplet} onChange={(e) => setTriplet(e.target.checked)} /> {t('Liên ba')}
          </label>
        </label>
        <label>
          <span>{t('Độ mạnh')}</span>
          <input type="range" min={0} max={100} step={5} value={strength} onChange={(e) => setStrength(Number(e.target.value))} />
          <span className="cmp-val">{strength}%</span>
        </label>
        <label className="cmp-check">
          <input type="checkbox" checked={ends} onChange={(e) => setEnds(e.target.checked)} /> {t('Cả cuối nốt (không chỉ đầu nốt)')}
        </label>
        <div className="cmp-radio-row" role="radiogroup" aria-label={t('Phạm vi')}>
          <label className="cmp-check">
            <input type="radio" checked={scope === 'selection'} disabled={!snap.selection.size} onChange={() => setScope('selection')} />{' '}
            {t('Nốt đang chọn ({n})', { n: snap.selection.size })}
          </label>
          <label className="cmp-check">
            <input type="radio" checked={scope === 'part'} onChange={() => setScope('part')} /> {t('Cả bè đang sửa')}
          </label>
        </div>
        {snap.canRequantize && (
          <p className="cmp-note">
            {t('Bản thu gần nhất giữ bản gốc: lượng tử hoá lại không cộng dồn sai số, hoặc trả về đúng như đã chơi.')}
          </p>
        )}
        <div className="cmp-form-actions">
          {snap.canRequantize && (
            <>
              <Btn onClick={() => (ctl.requantizeLast(null), onClose())} title={t('Bỏ lượng tử hoá của bản thu gần nhất')}>
                {t('Về bản thu gốc')}
              </Btn>
              <Btn onClick={() => (ctl.requantizeLast(opts()), onClose())}>{t('Lượng tử hoá lại bản thu')}</Btn>
            </>
          )}
          <span className="cmp-spacer" />
          <Btn onClick={onClose}>{t('Huỷ')}</Btn>
          <Btn className="primary" onClick={() => (ctl.quantize(opts(), scope), onClose())}>
            {t('Áp dụng')}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

// ───────── Dịch giọng ─────────

export function TransposeDialog({ ctl, snap, onClose }: { ctl: ComposeController; snap: ComposeSnapshot; onClose: () => void }) {
  const [amount, setAmount] = useState(0);
  const [diatonic, setDiatonic] = useState(false);
  const [scope, setScope] = useState<'selection' | 'part' | 'all'>(snap.selection.size ? 'selection' : 'part');
  const range = diatonic ? 14 : 24;
  return (
    <Modal title={t('Dịch giọng')} onClose={onClose}>
      <div className="cmp-form">
        <div className="cmp-radio-row">
          <label className="cmp-check">
            <input type="radio" checked={!diatonic} onChange={() => setDiatonic(false)} /> {t('Theo nửa cung')}
          </label>
          <label className="cmp-check">
            <input type="radio" checked={diatonic} onChange={() => setDiatonic(true)} /> {t('Theo bậc trong giọng')}
          </label>
        </div>
        <label>
          <span>{diatonic ? t('Số bậc') : t('Số nửa cung')}</span>
          <input type="range" min={-range} max={range} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
          <span className="cmp-val">{amount > 0 ? `+${amount}` : amount}</span>
        </label>
        <div className="cmp-chip-row">
          {(diatonic ? [-7, -1, 1, 7] : [-12, -1, 1, 12]).map((v) => (
            <Btn key={v} className="tiny" onClick={() => setAmount(v)}>
              {v > 0 ? `+${v}` : v}
              {Math.abs(v) === (diatonic ? 7 : 12) ? ` (${t('quãng 8')})` : ''}
            </Btn>
          ))}
        </div>
        <div className="cmp-radio-row" role="radiogroup" aria-label={t('Phạm vi')}>
          <label className="cmp-check">
            <input type="radio" checked={scope === 'selection'} disabled={!snap.selection.size} onChange={() => setScope('selection')} />{' '}
            {t('Nốt đang chọn ({n})', { n: snap.selection.size })}
          </label>
          <label className="cmp-check">
            <input type="radio" checked={scope === 'part'} onChange={() => setScope('part')} /> {t('Cả bè đang sửa')}
          </label>
          <label className="cmp-check">
            <input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> {t('Mọi bè (trừ trống)')}
          </label>
        </div>
        <div className="cmp-form-actions">
          <span className="cmp-spacer" />
          <Btn onClick={onClose}>{t('Huỷ')}</Btn>
          <Btn className="primary" disabled={!amount} onClick={() => (ctl.transpose(amount, diatonic, scope), onClose())}>
            {t('Áp dụng')}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

// ───────── Giọng / nhịp / tempo tại con trỏ ─────────

const BEAT_TYPES = [2, 4, 8, 16];

export function ScoreSettingsDialog({ ctl, snap, onClose }: { ctl: ComposeController; snap: ComposeSnapshot; onClose: () => void }) {
  const v = ctl.valuesAtCursor();
  const c = snap.composition;
  const [bpm, setBpm] = useState(v?.bpm ?? 120);
  const [beats, setBeats] = useState(v?.beats ?? 4);
  const [beatType, setBeatType] = useState(v?.beatType ?? 4);
  const [fifths, setFifths] = useState(v?.fifths ?? 0);
  const [mode, setMode] = useState<'major' | 'minor'>(v?.mode ?? 'major');
  const [title, setTitle] = useState(c?.title ?? '');
  const [composer, setComposerText] = useState(c?.composer ?? '');
  if (!v || !c) return null;
  const measure = (snap.cursorMeasure?.index ?? 0) + 1;
  const atStart = v.tick === 0;
  const has = (list: { tick: number }[]) => !atStart && list.some((x) => x.tick === v.tick);
  const apply = () => {
    if (title.trim() && title.trim() !== c.title) ctl.rename(title);
    if ((composer.trim() || undefined) !== c.composer) ctl.run((cur) => setComposer(cur, composer.trim() || undefined));
    if (bpm !== v.bpm) ctl.setTempoAtCursor(bpm);
    if (beats !== v.beats || beatType !== v.beatType) ctl.setMeterAtCursor(beats, beatType);
    if (fifths !== v.fifths || mode !== v.mode) ctl.setKeyAtCursor(fifths, mode);
    onClose();
  };
  return (
    <Modal title={t('Giọng, nhịp, tempo')} onClose={onClose}>
      <div className="cmp-form">
        <label>
          <span>{t('Tên bài')}</span>
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          <span>{t('Tác giả')}</span>
          <input value={composer} maxLength={120} onChange={(e) => setComposerText(e.target.value)} />
        </label>
        <p className="cmp-note">
          {atStart
            ? t('Đặt cho đầu bài (ô 1). Tua con trỏ tới ô khác để đổi giữa bài.')
            : t('Đổi từ ô {n} trở đi (vị trí con trỏ).', { n: measure })}
        </p>
        <label>
          <span>{t('Tempo')}</span>
          <input type="number" min={20} max={300} value={bpm} onChange={(e) => setBpm(Number(e.target.value) || 120)} />
          <span className="cmp-val">♩/{t('phút')}</span>
          {has(c.tempos) && (
            <Btn className="tiny" onClick={() => (ctl.removeChangeAtCursor('tempo'), onClose())}>
              {t('Bỏ đổi tempo')}
            </Btn>
          )}
        </label>
        <label>
          <span>{t('Nhịp')}</span>
          <input type="number" min={1} max={16} value={beats} onChange={(e) => setBeats(Math.max(1, Math.min(16, Number(e.target.value) || 4)))} />
          <span>/</span>
          <select value={beatType} onChange={(e) => setBeatType(Number(e.target.value))}>
            {BEAT_TYPES.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          {has(c.meters) && (
            <Btn className="tiny" onClick={() => (ctl.removeChangeAtCursor('meter'), onClose())}>
              {t('Bỏ đổi nhịp')}
            </Btn>
          )}
        </label>
        <label>
          <span>{t('Giọng')}</span>
          <select value={fifths} onChange={(e) => setFifths(Number(e.target.value))}>
            {Array.from({ length: 15 }, (_, i) => i - 7).map((f) => (
              <option key={f} value={f}>
                {keyName(f, mode)} ({f === 0 ? '0' : f > 0 ? `${f}♯` : `${-f}♭`})
              </option>
            ))}
          </select>
          <select value={mode} onChange={(e) => setMode(e.target.value as 'major' | 'minor')}>
            <option value="major">{t('trưởng')}</option>
            <option value="minor">{t('thứ')}</option>
          </select>
          {has(c.keys) && (
            <Btn className="tiny" onClick={() => (ctl.removeChangeAtCursor('key'), onClose())}>
              {t('Bỏ đổi giọng')}
            </Btn>
          )}
        </label>
        <div className="cmp-form-actions">
          <span className="cmp-spacer" />
          <Btn onClick={onClose}>{t('Huỷ')}</Btn>
          <Btn className="primary" onClick={apply}>
            {t('Áp dụng')}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

// ───────── Đoạn ─────────

const SECTION_PRESETS = ['Intro', 'A', 'B', 'C', 'Verse', 'Chorus', 'Bridge', 'Outro'];

export function SectionsDialog({ ctl, snap, onClose }: { ctl: ComposeController; snap: ComposeSnapshot; onClose: () => void }) {
  const [text, setText] = useState('');
  const sections = ctl.sections();
  const measures = snap.compiled?.measures ?? [];
  const measureNo = (tick: number) => {
    const i = measures.findIndex((m) => tick >= m.start && tick < m.end);
    return (i < 0 ? measures.length : i) + 1;
  };
  const add = (name: string) => {
    ctl.addSection(name);
    setText('');
  };
  void snap.composition; // vẽ lại khi bài đổi
  return (
    <Modal title={t('Đoạn')} onClose={onClose}>
      <div className="cmp-form">
        <p className="cmp-note">{t('Mốc đoạn đặt ở đầu ô chứa con trỏ (ô {n}). Bấm tên đoạn để nhảy tới.', { n: (snap.cursorMeasure?.index ?? 0) + 1 })}</p>
        <div className="cmp-chip-row">
          {SECTION_PRESETS.map((p) => (
            <Btn key={p} className="tiny" onClick={() => add(p === 'Chorus' ? t('Điệp khúc') : p === 'Verse' ? t('Phiên khúc') : p)}>
              {p === 'Chorus' ? t('Điệp khúc') : p === 'Verse' ? t('Phiên khúc') : p}
            </Btn>
          ))}
        </div>
        <label>
          <span>{t('Tên đoạn')}</span>
          <input value={text} maxLength={40} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && text.trim() && add(text)} />
          <Btn disabled={!text.trim()} onClick={() => add(text)}>
            {t('Thêm')}
          </Btn>
        </label>
        {sections.length === 0 ? (
          <p className="cmp-note">{t('Chưa có đoạn nào.')}</p>
        ) : (
          <ul className="cmp-list">
            {sections.map((s) => (
              <SectionRow
                key={s.mark.id}
                name={s.mark.text}
                range={`${measureNo(s.start)}–${Math.max(measureNo(s.start), measureNo(s.end - 1))}`}
                onJump={() => (ctl.jumpToSection(s.mark.id), onClose())}
                onLoop={() => (ctl.jumpToSection(s.mark.id, true), onClose())}
                onRename={(name) => ctl.renameMark(s.mark.id, name)}
                onDelete={() => ctl.removeMark(s.mark.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function SectionRow(p: { name: string; range: string; onJump: () => void; onLoop: () => void; onRename: (n: string) => void; onDelete: () => void }) {
  const [edit, setEdit] = useState<string | null>(null);
  return (
    <li className="cmp-list-row">
      {edit === null ? (
        <button type="button" className="link-btn cmp-list-main" onClick={p.onJump} title={t('Nhảy tới đoạn')}>
          {p.name}
        </button>
      ) : (
        <input
          className="cmp-list-main"
          value={edit}
          autoFocus
          maxLength={40}
          onChange={(e) => setEdit(e.target.value)}
          onBlur={() => (edit.trim() && p.onRename(edit), setEdit(null))}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      )}
      <span className="cmp-list-sub">{t('ô {r}', { r: p.range })}</span>
      <Btn className="tiny" onClick={p.onLoop} title={t('Lặp đoạn này khi phát')}>
        {t('Lặp')}
      </Btn>
      <Btn className="tiny" onClick={() => setEdit(p.name)}>
        {t('Đổi tên')}
      </Btn>
      <Btn className="tiny danger" onClick={p.onDelete}>
        {t('Xoá')}
      </Btn>
    </li>
  );
}
