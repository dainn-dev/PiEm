// Thanh công cụ Sáng tác: bài (Bài của tôi, tên, trạng thái lưu), phát / thu / nhập từng bước / gõ nhịp, công cụ
// Vẽ–Chọn–Xoá, trường độ, lưới (có liên ba), hoàn tác, giọng / nhịp / tempo tại con trỏ, các hộp thoại, hợp âm, lời,
// bản nhạc, ẩn đàn 3D, Xuất, Luyện bài này, chỗ cho nút của phần khác (`extraActions`: Chia sẻ, trạng thái đồng bộ).
// Điện thoại: một hàng biểu tượng cuộn ngang, phần ít dùng nằm trong menu "⋯".
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ComposeController, ComposeSnapshot } from '../../compose/ComposeController';
import type { MetronomeController } from '../../audio/MetronomeController';
import { MetronomeButton } from '../MetronomePanel';
import type { NoteValue } from '../../compose/stepInput';
import { keyAt, meterAt, tempoAt } from '../../compose/model';
import { t, type MsgKey } from '../../i18n';
import { Btn, Icon, keyName, popoverStyle, positionLabel } from './common';
import { divisionLabel, GRID_DIVISIONS } from './dialogs';

export type ComposeLayout = 'desktop' | 'landscape' | 'portrait';
export type ComposePanel = 'chords' | 'lyrics' | 'sheet' | 'piano' | 'parts';
export type ComposeDialog = 'quantize' | 'transpose' | 'score' | 'sections' | 'export' | 'pieces';

const VALUES: NoteValue[] = [1, 2, 4, 8, 16, 32];
/** Phím số của từng trường độ (kiểu MuseScore). */
const DIGIT: Record<number, number> = { 1: 7, 2: 6, 4: 5, 8: 4, 16: 3, 32: 2, 64: 1 };

interface ComposeToolbarProps {
  ctl: ComposeController;
  snap: ComposeSnapshot;
  layout: ComposeLayout;
  metronome: MetronomeController;
  panels: Record<ComposePanel, boolean>;
  onTogglePanel: (p: ComposePanel) => void;
  onDialog: (d: ComposeDialog) => void;
  onPractice: () => void;
  canPractice: boolean;
  onExit: () => void;
  extraActions?: ReactNode;
  /** Mở hộp Chia sẻ — điện thoại: thêm vào menu "⋯" vì nút Chia sẻ trong `extraActions` có thể bị đẩy khỏi hàng cuộn. */
  onShare?: () => void;
  /** Mở trình sửa dấu lặp cho ô ở con trỏ (mục "Dấu lặp…" trong menu "⋯"). */
  onBarMarks?: () => void;
}

export function ComposeToolbar(p: ComposeToolbarProps) {
  const { ctl, snap, layout } = p;
  const compact = layout !== 'desktop';
  const c = snap.composition;
  const tick = snap.cursorMeasure?.start ?? 0;
  const k = c ? keyAt(c, tick) : null;
  const m = c ? meterAt(c, tick) : null;
  const tp = c ? tempoAt(c, tick) : null;
  const rec = snap.recording;
  const undoTitle = snap.undoLabel ? t('Hoàn tác: {a} (Ctrl+Z)', { a: t(snap.undoLabel as MsgKey) }) : t('Hoàn tác (Ctrl+Z)');
  const redoTitle = snap.redoLabel ? t('Làm lại: {a} (Ctrl+Y)', { a: t(snap.redoLabel as MsgKey) }) : t('Làm lại (Ctrl+Y)');

  const saveText =
    snap.save.status === 'error'
      ? t('Lỗi lưu')
      : snap.storeError
        ? t('Chưa lưu trên máy')
        : snap.save.status === 'pending' || snap.save.status === 'saving'
          ? t('Đang lưu…')
          : snap.save.status === 'saved'
            ? t('Đã lưu')
            : '';

  const ro = snap.readOnly;
  const fileGroup = ro ? (
    <div className="cmp-group cmp-file">
      {layout !== 'portrait' && (
        <span className="cmp-title" title={t('Bài được chia sẻ — chỉ xem, nghe và luyện; "Lưu bản sao để sửa" để sửa')}>
          <span className="cmp-title-text">{c?.title ?? '…'}</span>
          <span className="cmp-save">{t('Chỉ xem')}</span>
        </span>
      )}
    </div>
  ) : (
    <div className="cmp-group cmp-file">
      <Btn title={t('Bài của tôi: mở, tạo, nhập, xoá bài')} onClick={() => p.onDialog('pieces')}>
        <Icon.folder />
        {!compact && <span className="lbl">{t('Bài của tôi')}</span>}
      </Btn>
      {layout !== 'portrait' && (
        <button
          type="button"
          className="cmp-title"
          title={t('Tên bài, tác giả, giọng, nhịp, tempo')}
          onClick={(e) => (e.currentTarget.blur(), p.onDialog('score'))}
        >
          <span className="cmp-title-text">{c?.title ?? '…'}</span>
          <span className={`cmp-save ${snap.save.status}${snap.storeError ? ' memory' : ''}`} title={snap.save.error ?? snap.storeError ?? undefined}>
            {saveText}
          </span>
        </button>
      )}
    </div>
  );

  const transport = (
    <div className="cmp-group cmp-transport">
      <Btn className="cmp-play" title={snap.playing ? t('Tạm dừng (Space)') : t('Phát (Space)')} onClick={() => ctl.togglePlay()} disabled={!snap.ready}>
        {snap.playing && !rec ? <Icon.pause /> : <Icon.play />}
      </Btn>
      {!ro && (
      <Btn
        className={`cmp-rec${rec ? ' on' : ''}`}
        title={rec ? t('Dừng thu (R)') : t('Thu vào bè đang sửa từ con trỏ — đếm vào, gõ nhịp (R)')}
        onClick={() => ctl.toggleRecording()}
        disabled={!snap.ready}
        active={!!rec}
      >
        {rec ? <Icon.stop /> : <Icon.record />}
        {!compact && <span className="lbl">{rec ? t('Dừng') : t('Thu')}</span>}
      </Btn>
      )}
      {!ro && (
      <Btn
        title={t('Nhập từng bước: chọn trường độ (1–7), bấm phím đàn để đặt nốt tại con trỏ; 0 = dấu lặng, Backspace = lùi')}
        onClick={() => ctl.setStepMode(!snap.stepMode)}
        active={snap.stepMode}
        disabled={!snap.ready || !!rec}
      >
        <Icon.step />
        {!compact && <span className="lbl">{t('Từng bước')}</span>}
      </Btn>
      )}
      {layout === 'desktop' && <MetronomeButton controller={p.metronome} />}
      <span className="cmp-pos" title={t('Vị trí con trỏ (ô.phách)')}>
        {rec ? t('● {n} nốt', { n: rec.notes }) : positionLabel(snap)}
      </span>
      {snap.loop && (
        <Btn className="tiny cmp-loop-clear" title={t('Bỏ lặp A–B')} onClick={() => ctl.setLoop(null)}>
          <Icon.loop /> ✕
        </Btn>
      )}
    </div>
  );

  const tools = (
    <div className="cmp-group cmp-tools">
      <div className="seg cmp-seg" role="group" aria-label={t('Công cụ')}>
        {(
          [
            ['draw', Icon.draw, t('Vẽ nốt')],
            ['select', Icon.select, t('Chọn / dời nốt')],
            ['erase', Icon.erase, t('Xoá nốt')],
          ] as const
        ).map(([id, Ic, title]) => (
          <button
            key={id}
            type="button"
            className={`seg-btn${snap.tool === id ? ' active' : ''}`}
            title={title}
            aria-label={title}
            aria-pressed={snap.tool === id}
            onClick={(e) => (e.currentTarget.blur(), ctl.setTool(id))}
          >
            <Ic />
          </button>
        ))}
      </div>
    </div>
  );

  const durations = (
    <div className="cmp-group cmp-durations">
      <div className="seg cmp-seg" role="group" aria-label={t('Trường độ')}>
        {VALUES.map((v) => (
          <button
            key={v}
            type="button"
            className={`seg-btn${snap.duration.value === v ? ' active' : ''}`}
            title={t('Trường độ {d} (phím {k})', { d: divisionLabel(v), k: DIGIT[v] })}
            aria-pressed={snap.duration.value === v}
            onClick={(e) => (e.currentTarget.blur(), ctl.setDuration({ value: v }))}
          >
            {divisionLabel(v)}
          </button>
        ))}
        <button
          type="button"
          className={`seg-btn${snap.duration.dots ? ' active' : ''}`}
          title={t('Chấm dôi (.)')}
          aria-pressed={!!snap.duration.dots}
          onClick={(e) => (e.currentTarget.blur(), ctl.toggleDot())}
        >
          ·
        </button>
        <button
          type="button"
          className={`seg-btn${snap.duration.triplet ? ' active' : ''}`}
          title={t('Liên ba (/)')}
          aria-pressed={snap.duration.triplet}
          onClick={(e) => (e.currentTarget.blur(), ctl.toggleTriplet())}
        >
          3
        </button>
      </div>
    </div>
  );

  const grid = (
    <div className="cmp-group cmp-grid">
      <label className="cmp-inline" title={t('Bám lưới khi vẽ / dời nốt')}>
        {!compact && <span className="lbl">{t('Lưới')}</span>}
        <select
          value={snap.grid.division}
          onChange={(e) => {
            ctl.setGrid({ division: Number(e.target.value) });
            e.currentTarget.blur();
          }}
          aria-label={t('Lưới')}
        >
          <option value={0}>{t('Tắt')}</option>
          {GRID_DIVISIONS.map((d) => (
            <option key={d} value={d}>
              {divisionLabel(d)}
            </option>
          ))}
        </select>
      </label>
      <Btn className="tiny" title={t('Lưới liên ba')} active={snap.grid.triplet} disabled={!snap.grid.division} onClick={() => ctl.setGrid({ triplet: !snap.grid.triplet })}>
        3
      </Btn>
    </div>
  );

  const history = (
    <div className="cmp-group cmp-history">
      <Btn title={undoTitle} onClick={() => ctl.undo()} disabled={!snap.canUndo}>
        <Icon.undo />
      </Btn>
      <Btn title={redoTitle} onClick={() => ctl.redo()} disabled={!snap.canRedo}>
        <Icon.redo />
      </Btn>
    </div>
  );

  const music = (
    <div className="cmp-group cmp-music">
      {k && m && tp && (
        <Btn className="cmp-sig" title={t('Giọng, nhịp, tempo tại con trỏ — bấm để đổi')} onClick={() => p.onDialog('score')}>
          {keyName(k.fifths, k.mode)} · {m.beats}/{m.beatType} · ♩{Math.round(tp.bpm)}
        </Btn>
      )}
      <Btn title={t('Hợp âm theo bậc, mẫu đệm, mẫu trống')} active={p.panels.chords} onClick={() => p.onTogglePanel('chords')}>
        <Icon.chord />
        {!compact && <span className="lbl">{t('Hợp âm')}</span>}
      </Btn>
      <Btn title={t('Gõ lời cho bè đang sửa')} active={p.panels.lyrics} onClick={() => p.onTogglePanel('lyrics')}>
        <Icon.lyric />
        {!compact && <span className="lbl">{t('Lời')}</span>}
      </Btn>
    </div>
  );

  const view = (
    <div className="cmp-group cmp-view">
      <Btn title={t('Hiện/ẩn bản nhạc (N)')} active={p.panels.sheet} onClick={() => p.onTogglePanel('sheet')}>
        <Icon.sheet />
        {!compact && <span className="lbl">{t('Bản nhạc')}</span>}
      </Btn>
      <Btn title={p.panels.piano ? t('Hiện đàn 3D') : t('Ẩn đàn 3D để piano roll rộng hơn')} active={!p.panels.piano} onClick={() => p.onTogglePanel('piano')}>
        <Icon.piano />
      </Btn>
      {layout === 'desktop' && !ro && (
        <Btn title={t('Xuất MIDI, MusicXML, WAV, PDF')} onClick={() => p.onDialog('export')}>
          <Icon.export />
          <span className="lbl">{t('Xuất')}</span>
        </Btn>
      )}
      {layout === 'desktop' && (
        <Btn title={t('Mở bài này ở chế độ Luyện tập (bè piano + bè đệm)')} onClick={p.onPractice} disabled={!p.canPractice}>
          <Icon.practice />
          <span className="lbl">{t('Luyện bài này')}</span>
        </Btn>
      )}
      {p.extraActions}
    </div>
  );

  return (
    <div className={`cmp-toolbar ${layout}`} role="toolbar" aria-label={t('Thanh công cụ Sáng tác')}>
      <div className="cmp-toolbar-main">
      {fileGroup}
      {transport}
      {ro ? (
        layout !== 'portrait' ? view : p.extraActions
      ) : layout === 'portrait' ? (
        <>
          {snap.stepMode && durations}
          {history}
          {p.extraActions}
        </>
      ) : (
        <>
          {tools}
          {durations}
          {grid}
          {history}
          {music}
          {view}
        </>
      )}
      </div>
      <MoreMenu {...p} />
      <Btn className="cmp-exit" title={t('Rời chế độ Sáng tác (bài đã tự lưu)')} onClick={p.onExit}>
        <Icon.close />
        {!compact && <span className="lbl">{t('Đóng')}</span>}
      </Btn>
    </div>
  );
}

/** Menu "⋯": hộp thoại, tuỳ chọn hiển thị, tuỳ chọn thu; điện thoại thêm các nút không vừa hàng. */
function MoreMenu(p: ComposeToolbarProps) {
  const { ctl, snap, layout } = p;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const item = (label: string, fn: () => void, opts: { disabled?: boolean; checked?: boolean } = {}) => (
    <button
      type="button"
      className={`cmp-menu-item${opts.checked ? ' checked' : ''}`}
      role={opts.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={opts.checked}
      disabled={opts.disabled}
      onClick={(e) => {
        e.currentTarget.blur();
        fn();
        if (opts.checked === undefined) setOpen(false);
      }}
    >
      {opts.checked !== undefined && <span className="cmp-check-mark">{opts.checked ? '✓' : ''}</span>}
      {label}
    </button>
  );
  const ro = snap.recordOptions;
  const compact = layout !== 'desktop';
  const readOnly = snap.readOnly;
  return (
    <div ref={wrap} className="cmp-more">
      <Btn title={t('Thêm')} onClick={() => setOpen((v) => !v)} active={open}>
        <Icon.more />
      </Btn>
      {open && (
        <div className="cmp-menu" role="menu" style={popoverStyle(wrap.current, 'right')}>
          {compact && (
            <>
              {layout === 'portrait' && item(t('Tên bài, giọng, nhịp, tempo…'), () => p.onDialog('score'))}
              {!readOnly && item(t('Xuất…'), () => p.onDialog('export'))}
              {item(t('Luyện bài này'), p.onPractice, { disabled: !p.canPractice })}
              {!readOnly && p.onShare && item(t('Chia sẻ…'), p.onShare)}
              {layout === 'portrait' && item(t('Bản nhạc (N)'), () => p.onTogglePanel('sheet'), { checked: p.panels.sheet })}
              {layout === 'portrait' && !readOnly && item(t('Hợp âm'), () => p.onTogglePanel('chords'), { checked: p.panels.chords })}
              {layout === 'portrait' && !readOnly && item(t('Lời'), () => p.onTogglePanel('lyrics'), { checked: p.panels.lyrics })}
              {/* Đàn 3D làm thanh công cụ dời chỗ → đóng menu (vị trí menu tính lúc mở sẽ lệch). */}
              {layout === 'portrait' && item(t('Đàn 3D'), () => (p.onTogglePanel('piano'), setOpen(false)), { checked: !p.panels.piano })}
              <div className="cmp-menu-sep" />
            </>
          )}
          {!readOnly && (
            <>
              {item(t('Lượng tử hoá…'), () => p.onDialog('quantize'))}
              {item(t('Dịch giọng…'), () => p.onDialog('transpose'))}
              {item(t('Đoạn (Intro / A / B / Điệp khúc)…'), () => p.onDialog('sections'))}
              {p.onBarMarks && item(t('Dấu lặp… (ô ở con trỏ)'), p.onBarMarks)}
              {item(t('Chèn ô nhịp trước con trỏ'), () => ctl.insertMeasureAtCursor())}
              {item(t('Xoá ô nhịp ở con trỏ'), () => ctl.deleteMeasureAtCursor())}
              {layout !== 'portrait' && item(t('Tên bài, giọng, nhịp, tempo…'), () => p.onDialog('score'))}
              {item(t('Kéo dài ×2'), () => ctl.stretch(2), { disabled: !snap.selection.size })}
              {item(t('Thu ngắn ×½'), () => ctl.stretch(0.5), { disabled: !snap.selection.size })}
              <div className="cmp-menu-sep" />
            </>
          )}
          {item(t('Hiện mờ các bè khác'), () => ctl.setView({ showOtherParts: !snap.showOtherParts }), { checked: snap.showOtherParts })}
          {item(t('Tô các phím trong gam'), () => ctl.setView({ scaleHighlight: !snap.scaleHighlight }), { checked: snap.scaleHighlight })}
          {item(t('Làn cường độ'), () => ctl.setView({ lanes: { ...snap.lanes, velocity: !snap.lanes.velocity } }), { checked: snap.lanes.velocity })}
          {item(t('Làn pedal'), () => ctl.setView({ lanes: { ...snap.lanes, pedal: !snap.lanes.pedal } }), { checked: snap.lanes.pedal })}
          {item(t('Cuộn theo vạch phát'), () => ctl.setView({ followPlayhead: !snap.followPlayhead }), { checked: snap.followPlayhead })}
          {!readOnly && (
          <>
          <div className="cmp-menu-sep" />
          <div className="cmp-menu-label">{t('Khi thu')}</div>
          {item(t('Thu đè (giữ nốt cũ)'), () => ctl.setView({ recordOptions: { ...ro, mode: ro.mode === 'overdub' ? 'replace' : 'overdub' } }), { checked: ro.mode === 'overdub' })}
          {item(t('Lượng tử hoá theo lưới ngay'), () => ctl.setView({ recordOptions: { ...ro, quantize: !ro.quantize } }), { checked: ro.quantize })}
          {item(t('Đếm vào một ô'), () => ctl.setView({ recordOptions: { ...ro, countIn: !ro.countIn } }), { checked: ro.countIn && !ro.free, disabled: !!ro.free })}
          {item(t('Thu tự do (không gõ nhịp — app đoán nhịp độ)'), () => ctl.setView({ recordOptions: { ...ro, free: !ro.free } }), { checked: !!ro.free })}
          {snap.part?.staves === 2 && (
            <>
              {item(t('Tự tách tay theo Đô giữa'), () => ctl.setView({ recordOptions: { ...ro, hand: 'auto' } }), { checked: ro.hand === 'auto' })}
              {item(t('Chỉ tay phải'), () => ctl.setView({ recordOptions: { ...ro, hand: 1 } }), { checked: ro.hand === 1 })}
              {item(t('Chỉ tay trái'), () => ctl.setView({ recordOptions: { ...ro, hand: 2 } }), { checked: ro.hand === 2 })}
            </>
          )}
          </>
          )}
        </div>
      )}
    </div>
  );
}
