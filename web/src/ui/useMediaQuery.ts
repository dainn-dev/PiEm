import { useCallback, useSyncExternalStore } from 'react';

/** Điện thoại dọc / cửa sổ hẹp. Giữ khớp với `@media (max-width: 640px) and (orientation: portrait)` trong styles.css. */
export const NARROW_PORTRAIT = '(max-width: 640px) and (orientation: portrait)';

/** Hook: kết quả `matchMedia(query)`, cập nhật khi đổi cỡ cửa sổ / xoay máy. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
