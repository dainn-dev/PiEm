import { useSyncExternalStore } from 'react';

/**
 * Màn hình thấp (điện thoại nằm ngang, cửa sổ thấp): bố cục gọn — thanh điều khiển một hàng, minimap chỉ còn dải phím,
 * bản nhạc nằm cạnh HUD. Giữ khớp với `@media (max-height: 560px)` trong styles.css.
 */
export const COMPACT_QUERY = '(max-height: 560px)';

const mql = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(COMPACT_QUERY) : null;

function subscribe(onChange: () => void): () => void {
  if (!mql) return () => {};
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

/** Đang ở bố cục gọn (đọc ngoài React, vd. khi giới hạn vị trí bảng bản nhạc). */
export const isCompact = (): boolean => mql?.matches ?? false;

/** Hook: true khi màn hình thấp (đổi theo cỡ cửa sổ / xoay máy). */
export function useCompact(): boolean {
  return useSyncExternalStore(subscribe, isCompact, () => false);
}
