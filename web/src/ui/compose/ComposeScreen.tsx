// Màn hình Sáng tác (thay dock dưới): thanh công cụ + danh sách bè + piano roll (+ bảng hợp âm, ô gõ lời) và các hộp
// thoại. Phím tắt của chế độ chỉ gắn khi màn hình này đang hiện → không đụng phím tắt của chế độ khác.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ComposeController } from '../../compose/ComposeController';
import type { MetronomeController } from '../../audio/MetronomeController';
import { keyAt } from '../../compose/model';
import { isTypingTarget } from '../format';
import { t } from '../../i18n';
import { PianoRoll } from './PianoRoll';
import { useCompose } from './common';
import { ComposeToolbar, type ComposeDialog, type ComposeLayout, type ComposePanel } from './ComposeToolbar';
import { PartList } from './PartList';
import { ChordPalette } from './ChordPalette';
import { LyricEditor } from './LyricEditor';
import { FreeTempoBar } from './FreeTempoBar';
import { QuantizeDialog, ScoreSettingsDialog, SectionsDialog, TransposeDialog } from './dialogs';
import { MyPieces } from './MyPieces';
import { ExportDialog } from './ExportDialog';
import { BarMarksEditor, type BarEditTarget } from './BarMarksEditor';
import './compose.css';

export interface ComposeScreenProps {
  ctl: ComposeController;
  metronome: MetronomeController;
  layout: ComposeLayout;
  /** Đàn 3D đang ẩn (piano roll chiếm cả màn hình). */
  pianoHidden: boolean;
  onTogglePiano: () => void;
  sheetOpen: boolean;
  onToggleSheet: () => void;
  /** "Luyện bài này". */
  onPractice: () => void;
  onExit: () => void;
  onError: (message: string) => void;
  /** Bài đang mở ở chế độ thường (MIDI / MusicXML / OMR) → "Sửa bài đang mở" trong Bài của tôi. */
  editCurrent?: { name: string; run: () => Promise<void> } | null;
  /** Nút của phần khác đặt trên thanh công cụ (Chia sẻ, trạng thái đồng bộ). */
  extraActions?: ReactNode;
  /** Mở hộp Chia sẻ (mục "Chia sẻ…" trong menu "⋯" trên điện thoại). */
  onShare?: () => void;
  /** Mở sẵn một hộp thoại (vd. "Bài của tôi" khi vào từ "Sửa bài đang mở"). */
  initialDialog?: ComposeDialog | null;
}

export function ComposeScreen(props: ComposeScreenProps) {
  const { ctl, layout } = props;
  const snap = useCompose(ctl);
  const [dialog, setDialog] = useState<ComposeDialog | null>(props.initialDialog ?? null);
  const [chords, setChords] = useState(false);
  const [lyrics, setLyrics] = useState(false);
  const closeDialog = useCallback(() => setDialog(null), []);
  // Trình sửa dấu lặp của một ô (chuột phải / nhấn giữ trên thước, hoặc "Dấu lặp…" = ô ở con trỏ).
  const [barEdit, setBarEdit] = useState<BarEditTarget | null>(null);
  const closeBarEdit = useCallback(() => setBarEdit(null), []);
  const problems = snap.compiled?.playProblems;
  const barProblems = useMemo(() => {
    const set = new Set<number>();
    for (const p of problems ?? []) if (p.measure !== undefined) set.add(p.measure);
    return set.size ? set : null;
  }, [problems]);

  const canPractice = !!snap.compiled?.song && snap.compiled.song.notes.length > 0;

  const togglePanel = (p: ComposePanel) => {
    if (p === 'chords') setChords((v) => !v);
    else if (p === 'lyrics') setLyrics((v) => !v);
    else if (p === 'sheet') props.onToggleSheet();
    else if (p === 'piano') props.onTogglePiano();
  };

  // Phím tắt chế độ Sáng tác.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.defaultPrevented) return;
      if (document.querySelector('[data-compose-dialog], .settings.open')) return;
      const mod = e.ctrlKey || e.metaKey;
      const s = ctl.getSnapshot();
      const done = () => e.preventDefault();
      // Bài chỉ-xem: chỉ phát / tua.
      if (s.readOnly && (mod || !['Space', 'Home', 'ArrowLeft', 'ArrowRight', 'Escape'].includes(e.code))) return;
      if (mod && !e.altKey) {
        switch (e.code) {
          case 'KeyZ':
            done();
            if (e.shiftKey) ctl.redo();
            else ctl.undo();
            return;
          case 'KeyY':
            done();
            ctl.redo();
            return;
          case 'KeyC':
            if (s.selection.size) (done(), ctl.copy());
            return;
          case 'KeyX':
            if (s.selection.size) (done(), ctl.cut());
            return;
          case 'KeyV':
            if (s.hasClipboard) (done(), ctl.paste());
            return;
          case 'KeyD':
            done();
            ctl.duplicateSelected();
            return;
          case 'KeyA':
            done();
            ctl.selectAll();
            return;
        }
        return;
      }
      if (e.altKey) return;
      if (e.repeat && !e.code.startsWith('Arrow')) return;
      switch (e.code) {
        case 'Space':
          done();
          ctl.togglePlay();
          return;
        case 'KeyR':
          if (e.shiftKey) return;
          done();
          ctl.toggleRecording();
          return;
        case 'Delete':
          done();
          ctl.deleteSelected();
          return;
        case 'Backspace':
          done();
          if (s.stepMode) ctl.stepBack();
          else ctl.deleteSelected();
          return;
        case 'Escape':
          if (s.stepMode) ctl.setStepMode(false);
          else ctl.clearSelection();
          return;
        case 'Period':
        case 'NumpadDecimal':
          done();
          ctl.toggleDot();
          return;
        case 'Slash':
        case 'NumpadDivide':
          done();
          ctl.toggleTriplet();
          return;
        case 'Digit0':
        case 'Numpad0':
          if (s.stepMode) (done(), ctl.stepRest());
          return;
        case 'Home':
          done();
          ctl.seekTick(0);
          return;
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight': {
          const dir = e.code.slice(5).toLowerCase() as 'up' | 'down' | 'left' | 'right';
          if (s.selection.size) {
            done();
            ctl.nudge(dir, e.shiftKey);
          } else if ((dir === 'left' || dir === 'right') && s.compiled) {
            done();
            const ms = s.compiled.measures;
            const i = s.cursorMeasure ? s.cursorMeasure.index : 0;
            const atStart = s.cursorMeasure && s.cursorTick === s.cursorMeasure.start;
            const target = dir === 'left' ? ms[Math.max(0, atStart ? i - 1 : i)] : ms[Math.min(ms.length - 1, i + 1)];
            if (target) ctl.seekTick(target.start);
          }
          return;
        }
      }
      const digit = /^(?:Digit|Numpad)([1-7])$/.exec(e.code);
      if (digit) {
        done();
        ctl.setDurationDigit(Number(digit[1]));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ctl]);

  const c = snap.composition;
  const part = snap.part;
  const scale = snap.scaleHighlight && c ? keyAt(c, snap.cursorTick) : null;
  const compactParts = layout !== 'desktop';
  const ro = snap.readOnly;

  return (
    <div className={`cmp-screen ${layout}${props.pianoHidden ? ' piano-hidden' : ''}${ro ? ' readonly' : ''}`} data-compose="">
      <ComposeToolbar
        ctl={ctl}
        snap={snap}
        layout={layout}
        metronome={props.metronome}
        panels={{ chords, lyrics, sheet: props.sheetOpen, piano: props.pianoHidden, parts: false }}
        onTogglePanel={togglePanel}
        onDialog={setDialog}
        onPractice={props.onPractice}
        canPractice={canPractice}
        onExit={props.onExit}
        extraActions={props.extraActions}
        onShare={props.onShare}
        onBarMarks={() => setBarEdit({ tick: snap.cursorMeasure?.start ?? snap.cursorTick })}
      />
      {snap.stepMode && (
        <div className="cmp-banner step">
          {t('Nhập từng bước: bấm phím đàn (MIDI / bàn phím máy tính / phím 3D) để đặt nốt tại con trỏ · 1–7 trường độ · . chấm dôi · / liên ba · 0 dấu lặng · Backspace lùi · Esc thoát')}
        </div>
      )}
      {snap.recording && (
        <div className="cmp-banner rec">
          {snap.recordOptions.free
            ? t('Thu tự do vào "{p}" — chơi theo nhịp của bạn (không gõ nhịp); dừng thì app đoán nhịp độ và đặt nốt vào ô nhịp · R / Space để dừng', { p: part?.name ?? '' })
            : t('Đang thu vào "{p}" — chơi trên đàn MIDI, micro, bàn phím máy tính hoặc phím 3D · R / Space để dừng', { p: part?.name ?? '' })}
          {snap.recording.takes > 1 && ` · ${t('lớp {n}', { n: snap.recording.takes })}`}
        </div>
      )}
      {!snap.recording && snap.freeTempo && !ro && <FreeTempoBar ctl={ctl} state={snap.freeTempo} />}
      {snap.storeError && <div className="cmp-banner warn">{snap.storeError}</div>}
      <div className="cmp-main">
        {compactParts ? (
          <div className="cmp-main-bar">
            <PartList ctl={ctl} snap={snap} compact />
            {layout === 'portrait' && <span className="cmp-hint">{t('Xoay ngang màn hình để sửa nốt thoải mái hơn')}</span>}
          </div>
        ) : (
          <PartList ctl={ctl} snap={snap} />
        )}
        <div className="cmp-roll">
          {c && part ? (
            <PianoRoll
              composition={c}
              partId={part.id}
              showOtherParts={snap.showOtherParts}
              selection={snap.selection}
              tool={ro ? 'select' : snap.tool}
              readOnly={ro}
              loopRange={snap.loop}
              snap={snap.snap}
              noteLength={snap.noteLength}
              getPlayheadTick={ctl.getPlayheadTick}
              followPlayhead={snap.followPlayhead}
              scaleHighlight={scale ? { fifths: scale.fifths, mode: scale.mode } : null}
              lanes={snap.lanes}
              onCommand={(cmd, opts) => ctl.push(cmd, opts)}
              onSelect={(ids) => ctl.select(ids)}
              onPreview={(midi, on, velocity) => ctl.preview(midi, on, velocity)}
              onSeek={(tick) => ctl.seekTick(tick)}
              onLoopChange={(range) => ctl.setLoop(range)}
              onBarMenu={ro ? undefined : (tick, at) => setBarEdit({ tick, x: at.x, y: at.y })}
              barProblems={barProblems}
            />
          ) : (
            <div className="cmp-loading">{t('Đang mở bài…')}</div>
          )}
        </div>
        {chords && !ro && <ChordPalette ctl={ctl} snap={snap} onClose={() => setChords(false)} />}
      </div>
      {lyrics && !ro && <LyricEditor ctl={ctl} snap={snap} onClose={() => setLyrics(false)} />}
      {barEdit && !ro && <BarMarksEditor ctl={ctl} snap={snap} target={barEdit} onClose={closeBarEdit} />}
      {dialog === 'quantize' && <QuantizeDialog ctl={ctl} snap={snap} onClose={closeDialog} />}
      {dialog === 'transpose' && <TransposeDialog ctl={ctl} snap={snap} onClose={closeDialog} />}
      {dialog === 'score' && <ScoreSettingsDialog ctl={ctl} snap={snap} onClose={closeDialog} />}
      {dialog === 'sections' && <SectionsDialog ctl={ctl} snap={snap} onClose={closeDialog} />}
      {dialog === 'export' && <ExportDialog ctl={ctl} snap={snap} onClose={closeDialog} onError={props.onError} />}
      {dialog === 'pieces' && <MyPieces ctl={ctl} snap={snap} onClose={closeDialog} onError={props.onError} editCurrent={props.editCurrent} />}
    </div>
  );
}
