import { useCallback, useEffect, useRef, useState } from 'react';
import { musicXmlText, parseMusicXml } from '../core';
import { isAndroid, isTauri } from '../platform';
import { createOmrService } from '../platform/omr';
import type { OmrService } from '../platform/omrTypes';
import type { OmrUiState } from './OmrDialog';
import type { ReviewData } from './ReviewScreen';
import { t } from '../i18n';
import { upgradeFromError } from '../license/upgrade';

const adviceDesktop = () => [
  t('Cài Audiveris 5.x (github.com/Audiveris/audiveris/releases), rồi mở lại PiEm.'),
  t('Đã cài mà vẫn báo lỗi: chạy thử Audiveris từ menu Start để chắc nó mở được.'),
];
const adviceWeb = () => [
  t('Bản web gửi bản nhạc lên server OMR (qua /api). Chạy server OMR của PiEm (apps/server, máy chủ cần Audiveris) rồi thử lại.'),
  t('Hoặc dùng bản desktop (npm run desktop) để nhận dạng ngay trên máy có Audiveris.'),
];
const adviceAny = () => t('Cách khác: tự chuyển PDF sang MusicXML bằng Audiveris hoặc MuseScore, rồi mở file .mxl bằng Mở bài.');

const isAbort = (err: unknown) => (err as { name?: string } | null)?.name === 'AbortError';
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Luồng PDF/ảnh → OMR → MusicXML: kiểm tra Audiveris/server, nhận dạng (theo dõi tiến độ, huỷ được),
 * đọc .mxl thành Song rồi giao ReviewData cho màn hình kiểm tra.
 */
export function useOmr({
  onReview,
  onError,
}: {
  onReview: (data: ReviewData) => void;
  onError: (text: string) => void;
}) {
  const [state, setState] = useState<OmrUiState | null>(null);
  const serviceRef = useRef<OmrService | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const service = useCallback(() => (serviceRef.current ??= createOmrService()), []);

  const start = useCallback(
    async (file: File) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const fileName = file.name;
      setState({ phase: 'checking', fileName });
      try {
        const avail = await service()
          .availability()
          .catch((err) => ({ ok: false, reason: messageOf(err), engine: undefined }));
        if (ctrl.signal.aborted) return;
        if (!avail.ok) {
          setState({
            phase: 'unavailable',
            fileName,
            reason: avail.reason ?? (isTauri ? t('Chưa tìm thấy Audiveris trên máy này.') : t('Không kết nối được server OMR.')),
            advice: isAndroid
              ? [t('Nhận dạng PDF trên bản máy tính (desktop hoặc web), rồi mở file .mxl trên điện thoại bằng Mở bài.'), adviceAny()]
              : [...(isTauri ? adviceDesktop() : adviceWeb()), adviceAny()],
          });
          return;
        }
        const startedAt = performance.now();
        const engine = avail.engine;
        setState({ phase: 'running', fileName, startedAt, progress: null, engine });
        const result = await service().transcribe(
          file,
          (progress) => {
            if (!ctrl.signal.aborted) setState({ phase: 'running', fileName, startedAt, progress, engine });
          },
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return;
        setState({ phase: 'parsing', fileName, startedAt, engine });
        const [song, xml] = await Promise.all([parseMusicXml(result.mxl, result.name), musicXmlText(result.mxl)]);
        if (ctrl.signal.aborted) return;
        if (song.notes.length === 0) throw new Error(t('bản nhận dạng không có note nào'));
        setState(null);
        onReview({
          original: file,
          mxl: result.mxl,
          mxlName: result.name,
          song,
          xml,
          cached: result.cached,
          elapsed: result.elapsed,
        });
      } catch (err) {
        if (isAbort(err) || ctrl.signal.aborted) return;
        setState(null);
        // Chưa đăng nhập / hết trang OMR tháng này → hộp đăng nhập / bảng nâng cấp (kèm thông báo lỗi như thường).
        upgradeFromError(err);
        onError(t('Nhận dạng "{name}" thất bại: {e}', { name: fileName, e: messageOf(err) }));
      } finally {
        if (abortRef.current === ctrl) abortRef.current = null;
      }
    },
    [service, onReview, onError],
  );

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setState(null);
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  return { state, start, cancel, service };
}
