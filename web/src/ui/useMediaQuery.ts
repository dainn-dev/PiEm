import { useCallback, useSyncExternalStore } from 'react';

/** Đã tắt chế độ dọc: luôn luôn hiển thị ở chế độ ngang. */
export const NARROW_PORTRAIT = 'not all';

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
