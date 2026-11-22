// Danh sách bè: chọn bè đang sửa, thêm bè (theo nhạc cụ), đổi tên, nhạc cụ, khoá, âm lượng, pan, tắt / solo, sắp thứ
// tự, xoá. Điện thoại ngang: thu thành nút menu (compact).
import { useEffect, useRef, useState } from 'react';
import type { ComposeController, ComposeSnapshot } from '../../compose/ComposeController';
import type { Clef, InstrumentId, Part } from '../../compose/types';
import { INSTRUMENTS } from '../../compose/model';
import { t } from '../../i18n';
import { Btn, Icon, INSTRUMENT_IDS, instrumentName, popoverStyle } from './common';
import { partColor } from './pianoRollMath';

const CLEFS: { id: Clef; name: () => string }[] = [
  { id: 'treble', name: () => t('Khoá Sol') },
  { id: 'bass', name: () => t('Khoá Fa') },
  { id: 'treble8vb', name: () => t('Khoá Sol 8vb') },
];

interface PartListProps {
  ctl: ComposeController;
  snap: ComposeSnapshot;
  /** Điện thoại ngang / dọc: chỉ nút menu, bấm mới mở danh sách. */
  compact?: boolean;
}

export function PartList({ ctl, snap, compact }: PartListProps) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);
  const c = snap.composition;
  if (!c) return null;
  const current = snap.part;
  if (compact) {
    return (
      <div ref={wrap} className="cmp-parts-compact">
        <Btn
          className="cmp-parts-menu-btn"
          title={t('Danh sách bè')}
          onClick={() => setOpen((v) => !v)}
          active={open}
        >
          <span className="cmp-part-dot" style={{ background: current ? partColor(c, current.id) : undefined }} />
          <span className="cmp-parts-current">{current?.name ?? t('Bè')}</span>
          <Icon.down />
        </Btn>
        {open && (
          <div className="cmp-parts-pop" style={popoverStyle(wrap.current, 'left')}>
            <PartRows ctl={ctl} snap={snap} onPicked={() => setOpen(false)} />
          </div>
        )}
      </div>
    );
  }
  return (
    <aside className="cmp-parts" aria-label={t('Danh sách bè')}>
      <PartRows ctl={ctl} snap={snap} />
    </aside>
  );
}

function PartRows({ ctl, snap, onPicked }: { ctl: ComposeController; snap: ComposeSnapshot; onPicked?: () => void }) {
  const c = snap.composition!;
  const [adding, setAdding] = useState<InstrumentId>('voice');
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <>
      <div className="cmp-parts-list">
        {c.parts.map((p, i) => (
          <PartRow
            key={p.id}
            ctl={ctl}
            part={p}
            index={i}
            count={c.parts.length}
            color={partColor(c, p.id)}
            selected={p.id === snap.partId}
            readOnly={snap.readOnly}
            expanded={expanded === p.id}
            onExpand={() => setExpanded((e) => (e === p.id ? null : p.id))}
            onPick={() => {
              ctl.setPart(p.id);
              onPicked?.();
            }}
          />
        ))}
      </div>
      {!snap.readOnly && (
        <div className="cmp-parts-add">
          <select
            value={adding}
            onChange={(e) => setAdding(e.target.value as InstrumentId)}
            aria-label={t('Nhạc cụ của bè mới')}
            title={t('Nhạc cụ của bè mới')}
          >
            {INSTRUMENT_IDS.map((id) => (
              <option key={id} value={id}>
                {instrumentName(id)}
              </option>
            ))}
          </select>
          <Btn title={t('Thêm bè với nhạc cụ đã chọn')} onClick={() => ctl.addPart(adding)}>
            + {t('Thêm bè')}
          </Btn>
        </div>
      )}
    </>
  );
}

interface PartRowProps {
  ctl: ComposeController;
  part: Part;
  index: number;
  count: number;
  color: string;
  selected: boolean;
  readOnly: boolean;
  expanded: boolean;
  onExpand: () => void;
  onPick: () => void;
}

function PartRow({ ctl, part, index, count, color, selected, readOnly, expanded, onExpand, onPick }: PartRowProps) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(part.name);
  const commitName = () => {
    setEditing(false);
    const v = name.trim();
    if (v && v !== part.name) ctl.updatePart(part.id, { name: v });
    else setName(part.name);
  };
  const changeInstrument = (id: InstrumentId) => {
    const info = INSTRUMENTS[id];
    ctl.updatePart(part.id, {
      instrument: id,
      program: info.program,
      staves: info.staves,
      clef: info.clef,
      transpose: info.transpose,
    });
  };
  const drums = part.instrument === 'drums';
  return (
    <div className={`cmp-part${selected ? ' selected' : ''}${part.muted ? ' muted' : ''}`} data-part-id={part.id}>
      <div className="cmp-part-row">
        <button
          type="button"
          className="cmp-part-pick"
          onClick={(e) => {
            e.currentTarget.blur();
            onPick();
          }}
          onDoubleClick={() => {
            if (readOnly) return;
            setName(part.name);
            setEditing(true);
          }}
          title={readOnly ? part.name : t('Sửa bè này (nhấp đúp để đổi tên)')}
        >
          <span className="cmp-part-dot" style={{ background: color }} />
          {editing ? (
            <input
              className="cmp-part-name-input"
              value={name}
              autoFocus
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              onBlur={commitName}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitName();
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setName(part.name);
                  setEditing(false);
                }
              }}
            />
          ) : (
            <span className="cmp-part-name">{part.name}</span>
          )}
          <span className="cmp-part-count">{part.notes.length}</span>
        </button>
        <button
          type="button"
          className={`cmp-ms${part.muted ? ' on' : ''}`}
          title={part.muted ? t('Bật tiếng bè') : t('Tắt tiếng bè')}
          aria-pressed={part.muted}
          onClick={(e) => {
            e.currentTarget.blur();
            ctl.updatePart(part.id, { muted: !part.muted });
          }}
        >
          M
        </button>
        <button
          type="button"
          className={`cmp-ms solo${part.solo ? ' on' : ''}`}
          title={part.solo ? t('Bỏ solo') : t('Solo: chỉ nghe bè này (và các bè solo khác)')}
          aria-pressed={part.solo}
          onClick={(e) => {
            e.currentTarget.blur();
            ctl.updatePart(part.id, { solo: !part.solo });
          }}
        >
          S
        </button>
        {!readOnly && (
          <button
            type="button"
            className={`cmp-ms more${expanded ? ' on' : ''}`}
            title={t('Thuộc tính bè')}
            aria-expanded={expanded}
            onClick={(e) => {
              e.currentTarget.blur();
              onExpand();
            }}
          >
            ⋯
          </button>
        )}
      </div>
      {expanded && !readOnly && (
        <div className="cmp-part-props">
          <label>
            <span>{t('Tên')}</span>
            <input
              value={editing ? part.name : name}
              maxLength={60}
              onFocus={() => setName(part.name)}
              onChange={(e) => setName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </label>
          <label>
            <span>{t('Nhạc cụ')}</span>
            <select value={part.instrument} onChange={(e) => changeInstrument(e.target.value as InstrumentId)}>
              {INSTRUMENT_IDS.map((id) => (
                <option key={id} value={id}>
                  {instrumentName(id)}
                </option>
              ))}
            </select>
          </label>
          {!drums && part.staves === 1 && (
            <label>
              <span>{t('Khoá')}</span>
              <select value={part.clef ?? 'treble'} onChange={(e) => ctl.updatePart(part.id, { clef: e.target.value as Clef })}>
                {CLEFS.map((cl) => (
                  <option key={cl.id} value={cl.id}>
                    {cl.name()}
                  </option>
                ))}
              </select>
            </label>
          )}
          {part.instrument === 'piano' && (
            <label>
              <span>{t('Số khuông')}</span>
              <select value={part.staves} onChange={(e) => ctl.updatePart(part.id, { staves: Number(e.target.value) as 1 | 2 })}>
                <option value={2}>{t('2 khuông (hai tay)')}</option>
                <option value={1}>{t('1 khuông')}</option>
              </select>
            </label>
          )}
          <label>
            <span>{t('Âm lượng')}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(part.volume * 100)}
              onChange={(e) => ctl.updatePart(part.id, { volume: Number(e.target.value) / 100 }, { coalesceKey: `vol:${part.id}` })}
              onPointerUp={() => ctl.endCoalesce()}
            />
            <span className="cmp-val">{Math.round(part.volume * 100)}</span>
          </label>
          <label>
            <span>{t('Pan')}</span>
            <input
              type="range"
              min={-100}
              max={100}
              value={Math.round(part.pan * 100)}
              onChange={(e) => ctl.updatePart(part.id, { pan: Number(e.target.value) / 100 }, { coalesceKey: `pan:${part.id}` })}
              onPointerUp={() => ctl.endCoalesce()}
              onDoubleClick={() => ctl.updatePart(part.id, { pan: 0 })}
            />
            <span className="cmp-val">{part.pan === 0 ? 'C' : part.pan < 0 ? `L${Math.round(-part.pan * 100)}` : `R${Math.round(part.pan * 100)}`}</span>
          </label>
          <div className="cmp-part-actions">
            <Btn className="tiny" title={t('Đưa bè lên')} disabled={index === 0} onClick={() => ctl.movePart(part.id, index - 1)}>
              <Icon.up />
            </Btn>
            <Btn className="tiny" title={t('Đưa bè xuống')} disabled={index >= count - 1} onClick={() => ctl.movePart(part.id, index + 1)}>
              <Icon.down />
            </Btn>
            <span className="cmp-spacer" />
            <Btn
              className="tiny danger"
              title={t('Xoá bè (hoàn tác được)')}
              disabled={count <= 1}
              onClick={() => ctl.removePart(part.id)}
            >
              <Icon.trash /> {t('Xoá bè')}
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}
