import { useEffect, useState } from 'react';
import { isScoreFile, scoreFormatsText } from '../score/scoreFiles';
import { t } from '../i18n';

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;

/** Kéo thả file bản nhạc (MIDI, MusicXML, PDF, ảnh) vào bất kỳ đâu trên cửa sổ; hiện lớp phủ khi đang kéo. */
export function FileDrop({ onFile }: { onFile: (file: File) => void }) {
  const [over, setOver] = useState(false);

  useEffect(() => {
    let depth = 0; // dragenter/dragleave bắn cho từng phần tử con
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const overFn = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      const file = files.find((f) => isScoreFile(f.name)) ?? files[0];
      if (file) onFile(file);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', overFn);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', overFn);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [onFile]);

  if (!over) return null;
  return (
    <div className="drop-overlay">
      <div className="drop-box">{t('Thả file bản nhạc để mở — {formats}', { formats: scoreFormatsText() })}</div>
    </div>
  );
}
