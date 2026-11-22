// Xuất bài: .piem (giữ mọi thứ), MIDI, MusicXML (.musicxml / .mxl), WAV (dựng offline, có pedal), PDF (hộp in, chọn
// "Lưu thành PDF"). Phạm vi: cả tổng phổ hoặc chỉ bè đang sửa (MusicXML / PDF / MIDI / WAV).
import { useState } from 'react';
import type { ComposeController, ComposeSnapshot } from '../../compose/ComposeController';
import { exportAndSave, type ExportKind } from '../../compose/export';
import { t } from '../../i18n';
import { Btn, Modal } from './common';

const KINDS: { kind: ExportKind; name: () => string; desc: () => string }[] = [
  { kind: 'piem', name: () => t('Bài PiEm (.piem)'), desc: () => t('Giữ đủ mọi thứ (bè, lời, đoạn) — mở lại để sửa tiếp') },
  { kind: 'midi', name: () => 'MIDI (.mid)', desc: () => t('Mở trong DAW / đàn điện; mỗi bè một track') },
  { kind: 'musicxml', name: () => 'MusicXML (.musicxml)', desc: () => t('Mở trong MuseScore, Finale, Sibelius… (có lời, hợp âm)') },
  { kind: 'mxl', name: () => t('MusicXML nén (.mxl)'), desc: () => t('Như MusicXML, tệp gọn hơn') },
  { kind: 'wav', name: () => t('Âm thanh (.wav)'), desc: () => t('Dựng tiếng như khi phát trong app') },
  { kind: 'pdf', name: () => t('PDF / In'), desc: () => t('Mở hộp in — chọn "Lưu thành PDF"') },
];

export function ExportDialog({ ctl, snap, onClose, onError }: { ctl: ComposeController; snap: ComposeSnapshot; onClose: () => void; onError: (m: string) => void }) {
  const [kind, setKind] = useState<ExportKind>('musicxml');
  const [scope, setScope] = useState<'all' | 'part'>('all');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const c = snap.composition;
  if (!c) return null;
  const scoped = kind !== 'piem' && c.parts.length > 1;
  const run = async () => {
    setBusy(true);
    setDone(null);
    try {
      await ctl.flush();
      const r = await exportAndSave(c, kind, {
        partIds: scoped && scope === 'part' ? [snap.partId] : undefined,
        piano: ctl.deps.sampler,
        rack: ctl.deps.rack,
      });
      setDone(r.blob ? t('Đã xuất {f}', { f: r.fileName }) : t('Đã mở hộp in'));
    } catch (e) {
      onError(t('Không xuất được: {e}', { e: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t('Xuất bài')} onClose={onClose}>
      <div className="cmp-form">
        <div className="cmp-export-kinds" role="radiogroup" aria-label={t('Định dạng')}>
          {KINDS.map((k) => (
            <label key={k.kind} className={`cmp-export-kind${kind === k.kind ? ' active' : ''}`}>
              <input type="radio" name="cmp-export" checked={kind === k.kind} onChange={() => setKind(k.kind)} />
              <span className="cmp-export-name">{k.name()}</span>
              <span className="cmp-export-desc">{k.desc()}</span>
            </label>
          ))}
        </div>
        {scoped && (
          <div className="cmp-radio-row" role="radiogroup" aria-label={t('Phạm vi')}>
            <label className="cmp-check">
              <input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> {t('Tổng phổ (mọi bè)')}
            </label>
            <label className="cmp-check">
              <input type="radio" checked={scope === 'part'} onChange={() => setScope('part')} /> {t('Chỉ bè "{p}"', { p: snap.part?.name ?? '' })}
            </label>
          </div>
        )}
        {done && <p className="cmp-note ok">{done}</p>}
        <div className="cmp-form-actions">
          <span className="cmp-spacer" />
          <Btn onClick={onClose}>{t('Đóng')}</Btn>
          <Btn className="primary" disabled={busy} onClick={() => void run()}>
            {busy ? (kind === 'wav' ? t('Đang dựng âm thanh…') : t('Đang xuất…')) : t('Xuất')}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}
