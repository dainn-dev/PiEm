import { t } from '../i18n';
// Phân loại file người dùng mở: MIDI / MusicXML đọc thẳng, PDF / ảnh phải qua OMR (Audiveris).

export type ScoreFileKind = 'midi' | 'musicxml' | 'pdf' | 'image';

const KINDS: [RegExp, ScoreFileKind][] = [
  [/\.midi?$/i, 'midi'],
  [/\.(mxl|musicxml|xml)$/i, 'musicxml'],
  [/\.pdf$/i, 'pdf'],
  [/\.(png|jpe?g|tiff?)$/i, 'image'],
];

export function scoreFileKind(name: string): ScoreFileKind | null {
  for (const [re, kind] of KINDS) if (re.test(name)) return kind;
  return null;
}

export const isScoreFile = (name: string) => scoreFileKind(name) !== null;

/** Cho thuộc tính accept của <input type="file">. */
export const SCORE_ACCEPT =
  '.mid,.midi,audio/midi,audio/x-midi,.mxl,.musicxml,.xml,.pdf,application/pdf,.png,.jpg,.jpeg,.tif,.tiff';

export const scoreFormatsText = (): string => t('MIDI, MusicXML (.mxl, .musicxml), PDF hoặc ảnh bản nhạc');

/** "bai hat.pdf" → "bai hat" */
export const baseName = (name: string) => name.replace(/\.[^./\\]+$/, '');

export function imageMime(name: string): string {
  if (/\.png$/i.test(name)) return 'image/png';
  if (/\.jpe?g$/i.test(name)) return 'image/jpeg';
  if (/\.tiff?$/i.test(name)) return 'image/tiff';
  return 'application/octet-stream';
}
