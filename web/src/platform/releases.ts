// Bản phát hành mới nhất trên GitHub Releases (__RELEASE_REPO__, repo công khai chỉ chứa bộ cài): link tải bộ cài
// Windows (.exe), macOS (.dmg) và APK Android cho trang Tải app của landing page.
import { useEffect, useState } from 'react';

export type DownloadOs = 'windows' | 'mac' | 'android';

export interface ReleaseAsset {
  url: string;
  name: string;
  size: number;
  /** Phiên bản của tệp (máy tính và Android có dãy phiên bản riêng). */
  version: string;
}

export interface LatestRelease {
  /** Phiên bản máy tính (Windows / macOS). */
  version: string;
  /** Phiên bản Android (dãy số riêng; null nếu chưa có). */
  androidVersion: string | null;
  date: string | null;
  /** Trang release trên GitHub (dự phòng khi thiếu tệp cho một hệ điều hành). */
  pageUrl: string;
  assets: Partial<Record<DownloadOs, ReleaseAsset>>;
}

const PATTERNS: Record<DownloadOs, RegExp> = {
  windows: /\.exe$/i,
  mac: /\.dmg$/i,
  android: /\.apk$/i,
};

/** Trang PiEm trên Microsoft Store (bản Windows, Store tự cập nhật). */
export const MS_STORE_URL = 'https://apps.microsoft.com/detail/9NB4BFQN22SH';

/** Trang danh sách release (dùng khi API lỗi). */
export const RELEASES_PAGE = `https://github.com/${__RELEASE_REPO__}/releases/latest`;

interface GhRelease {
  tag_name?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  html_url?: string;
  assets?: { name: string; browser_download_url: string; size: number }[];
}

const verOf = (tag: string) => tag.replace(/^(android-)?v/, '');
const newer = (a: string, b: string) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
};
/** Release mới nhất (theo số phiên bản) có tag khớp `tagRe` và có tệp khớp `fileRe`. */
function newest(list: GhRelease[], tagRe: RegExp, fileRe: RegExp): GhRelease | null {
  return (
    list
      .filter((r) => !r.draft && !r.prerelease && tagRe.test(r.tag_name ?? '') && r.assets?.some((x) => fileRe.test(x.name)))
      .sort((a, b) => (newer(verOf(a.tag_name ?? ''), verOf(b.tag_name ?? '')) ? -1 : 1))[0] ?? null
  );
}

let cache: Promise<LatestRelease> | null = null;

export function fetchLatestRelease(): Promise<LatestRelease> {
  cache ??= fetch(`https://api.github.com/repos/${__RELEASE_REPO__}/releases?per_page=30`, {
    headers: { Accept: 'application/vnd.github+json' },
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
      const list = (await res.json()) as GhRelease[];
      const desktop = newest(list, /^v\d/, /\.(exe|dmg)$/i);
      // Android: release android-v* (từ khi tách phiên bản); trước đó APK nằm chung release máy tính.
      const android = newest(list, /^android-v\d/, PATTERNS.android) ?? newest(list, /^v\d/, PATTERNS.android);
      const assets: LatestRelease['assets'] = {};
      for (const os of Object.keys(PATTERNS) as DownloadOs[]) {
        const rel = os === 'android' ? android : desktop;
        const a = rel?.assets?.find((x) => PATTERNS[os].test(x.name));
        if (a && rel) assets[os] = { url: a.browser_download_url, name: a.name, size: a.size, version: verOf(rel.tag_name ?? '') };
      }
      return {
        version: verOf(desktop?.tag_name ?? ''),
        androidVersion: android ? verOf(android.tag_name ?? '') : null,
        date: desktop?.published_at ?? null,
        pageUrl: desktop?.html_url ?? RELEASES_PAGE,
        assets,
      };
    })
    .catch((e) => {
      cache = null; // lần sau thử lại
      throw e;
    });
  return cache;
}

export function useLatestRelease(): { release: LatestRelease | null; error: boolean } {
  const [release, setRelease] = useState<LatestRelease | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    fetchLatestRelease()
      .then((r) => live && setRelease(r))
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, []);
  return { release, error };
}

/** Đoán hệ điều hành của khách để làm nổi nút tải phù hợp (iOS / Linux → null). */
export function detectOs(ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): DownloadOs | null {
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return null;
  if (/Macintosh|Mac OS X/i.test(ua)) return 'mac';
  if (/Windows/i.test(ua)) return 'windows';
  return null;
}
