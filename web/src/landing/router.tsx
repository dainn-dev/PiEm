// Router tối giản cho landing page (History API, không thêm thư viện). nginx trả index.html cho mọi đường dẫn
// (try_files … /index.html) nên tải lại trang ở /pricing, /account… vẫn đúng.
import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((cb) => cb());
if (typeof window !== 'undefined') window.addEventListener('popstate', emit);

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Đổi trang (không tải lại). `replace`: không thêm vào lịch sử. */
export function navigate(to: string, { replace = false }: { replace?: boolean } = {}): void {
  const cur = location.pathname + location.search + location.hash;
  if (to !== cur) {
    if (replace) history.replaceState(null, '', to);
    else history.pushState(null, '', to);
    emit();
  }
  const hash = to.includes('#') ? to.slice(to.indexOf('#') + 1) : '';
  if (hash) requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' }));
  else window.scrollTo({ top: 0 });
}

/** Đường dẫn hiện tại (pathname), vẽ lại khi đổi trang. */
export function usePath(): string {
  return useSyncExternalStore(subscribe, () => location.pathname, () => '/');
}

/** Tham số query hiện tại. */
export function useQuery(): URLSearchParams {
  const search = useSyncExternalStore(subscribe, () => location.search, () => '');
  return new URLSearchParams(search);
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { to: string };

/** Thẻ <a> điều hướng trong landing (giữ Ctrl/Cmd-click mở tab mới như link thường). */
export function Link({ to, onClick, ...rest }: LinkProps) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={handle} {...rest} />;
}
