// Bản phát hành mới nhất trên GitHub Releases (__RELEASE_REPO__, repo công khai chỉ chứa bộ cài): link tải bộ cài
// Windows (.exe), macOS (.dmg) và APK Android cho trang Tải app của landing page.
import { useEffect, useState } from 'react';

export type DownloadOs = 'windows' | 'mac' | 'android';

export interface ReleaseAsset {
  url: string;
  name: string;
  size: number;
}

export interface LatestRelease {
  version: string;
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

/** Trang danh sách release (dùng khi API lỗi). */
export const RELEASES_PAGE = `https://github.com/${__RELEASE_REPO__}/releases/latest`;

let cache: Promise<LatestRelease> | null = null;

export function fetchLatestRelease(): Promise<LatestRelease> {
  cache ??= fetch(`https://api.github.com/repos/${__RELEASE_REPO__}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
      const r = (await res.json()) as {
        tag_name?: string;
        published_at?: string;
        html_url?: string;
        assets?: { name: string; browser_download_url: string; size: number }[];
      };
      const assets: LatestRelease['assets'] = {};
      for (const os of Object.keys(PATTERNS) as DownloadOs[]) {
        const a = r.assets?.find((x) => PATTERNS[os].test(x.name));
        if (a) assets[os] = { url: a.browser_download_url, name: a.name, size: a.size };
      }
      return {
        version: (r.tag_name ?? '').replace(/^v/, ''),
        date: r.published_at ?? null,
        pageUrl: r.html_url ?? RELEASES_PAGE,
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
