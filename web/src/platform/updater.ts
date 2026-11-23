// Cập nhật phần mềm.
// - Desktop (Tauri): lệnh Rust update_* (tauri-plugin-updater: tải gói cài đã ký, kiểm chữ ký, cài, mở lại).
// - Web: so mã build trong /version.json (sinh khi `vite build`) với bản đang chạy → tải lại trang.
// - Android: tìm APK trong GitHub Release mới nhất (__RELEASE_REPO__); MainActivity tải, kiểm SHA-256 + chữ ký,
//   mở trình cài đặt hệ thống (PiEmNative.downloadUpdate / installUpdate, tiến độ qua sự kiện `piem-update`).
// UpdateManager giữ trạng thái chung cho nút Cài đặt (chấm báo) và mục "Thông tin & cập nhật".
import { isAndroid, isTauri } from '.';
import { t } from '../i18n';

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes?: string | null;
  date?: string | null;
}

/** desktop: tự cập nhật · web: tải lại trang · android: tải APK mới rồi mở trình cài đặt hệ thống. */
export type UpdateKind = 'desktop' | 'web' | 'android';

export type UpdateStatus =
  | 'idle'
  | 'unconfigured' // desktop chưa có máy chủ cập nhật / web chạy bản dev
  | 'checking'
  | 'uptodate'
  | 'available'
  | 'downloading'
  | 'ready' // đã tải + kiểm chữ ký, chờ cài
  | 'installing'
  | 'error';

export interface UpdateState {
  status: UpdateStatus;
  info: UpdateInfo | null;
  /** Tải về: byte đã tải / tổng (null nếu máy chủ không báo). */
  progress: { downloaded: number; total: number | null } | null;
  error: string | null;
  /** Lần kiểm tra gần nhất (ms). */
  checkedAt: number | null;
}

interface Backend {
  readonly kind: UpdateKind;
  configured(): Promise<boolean>;
  check(): Promise<UpdateInfo | null>;
  download(onProgress: (downloaded: number, total: number | null) => void): Promise<void>;
  install(): Promise<void>;
}

let storeBuild = false;

/** Bản desktop cài từ Microsoft Store (gói MSIX): Store lo cập nhật, app không tự cập nhật. Biết sau lần `configured()` đầu. */
export const isStoreBuild = () => storeBuild;

const tauriBackend = (): Backend => ({
  kind: 'desktop',
  async configured() {
    const { invoke } = await import('@tauri-apps/api/core');
    const cfg = await invoke<{ configured: boolean; store?: boolean }>('update_config');
    storeBuild = !!cfg.store;
    return cfg.configured;
  },
  async check() {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<UpdateInfo | null>('update_check');
  },
  async download(onProgress) {
    const { invoke } = await import('@tauri-apps/api/core');
    const { listen } = await import('@tauri-apps/api/event');
    const off = await listen<{ downloaded: number; total: number | null }>('update:progress', (e) =>
      onProgress(e.payload.downloaded, e.payload.total ?? null),
    );
    try {
      await invoke('update_download');
    } finally {
      off();
    }
  },
  async install() {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('update_install'); // Windows: trình cài đóng app rồi mở lại bản mới
  },
});

const webBackend = (): Backend => ({
  kind: 'web',
  async configured() {
    return !import.meta.env.DEV; // dev server không có version.json
  },
  async check() {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(t('Không đọc được /version.json (HTTP {status})', { status: res.status }));
    const latest = (await res.json()) as { version: string; build: string; time?: string };
    if (latest.build === __BUILD_ID__) return null;
    return { version: latest.version, currentVersion: __APP_VERSION__, date: latest.time ?? null };
  },
  async download() {
    // Bản web: tải lại trang là có bản mới.
  },
  async install() {
    location.reload();
  },
});

/** Lệnh cập nhật của MainActivity (APK cũ không có → coi như chưa hỗ trợ). */
interface AndroidUpdateBridge {
  downloadUpdate?: (url: string, sha256: string) => boolean;
  installUpdate?: () => 'started' | 'permission' | 'missing';
}

interface UpdateEventDetail {
  state: 'progress' | 'done' | 'error';
  downloaded?: number;
  total?: number | null;
  message?: string;
}

interface GithubAsset {
  name: string;
  browser_download_url: string;
  digest?: string | null;
}

/** So phiên bản dạng 1.2.3 (bỏ "v" và phần sau "-" / "+"). */
export function newerVersion(a: string, b: string): boolean {
  const parts = (v: string) => v.replace(/^v/, '').split(/[-+]/)[0].split('.').map((x) => Number(x) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

const androidBackend = (): Backend => {
  const bridge = () => window.PiEmNative as AndroidUpdateBridge | undefined;
  let apk: { url: string; sha256: string } | null = null;
  return {
    kind: 'android',
    async configured() {
      return !!__RELEASE_REPO__ && typeof bridge()?.downloadUpdate === 'function';
    },
    async check() {
      // Android có dãy phiên bản riêng: release `android-v<x.y.z>` (không phải "latest" của repo — đó là bản máy tính).
      const res = await fetch(`https://api.github.com/repos/${__RELEASE_REPO__}/releases?per_page=30`, { cache: 'no-store' });
      if (!res.ok) throw new Error(t('Không đọc được danh sách bản phát hành (HTTP {status})', { status: res.status }));
      type Rel = { tag_name: string; draft?: boolean; prerelease?: boolean; body?: string | null; published_at?: string | null; assets: GithubAsset[] };
      const list = (await res.json()) as Rel[];
      const rel = list
        .filter((r) => !r.draft && !r.prerelease && /^android-v\d/.test(r.tag_name) && r.assets.some((a) => /\.apk$/i.test(a.name)))
        .sort((a, b) => (newerVersion(a.tag_name.replace(/^android-v/, ''), b.tag_name.replace(/^android-v/, '')) ? -1 : 1))[0];
      if (!rel) return null;
      const version = rel.tag_name.replace(/^android-v/, '');
      const asset = rel.assets.find((a) => /\.apk$/i.test(a.name));
      if (!asset || !newerVersion(version, __APP_VERSION__)) return null;
      apk = {
        url: asset.browser_download_url,
        sha256: asset.digest?.startsWith('sha256:') ? asset.digest.slice(7) : '',
      };
      return { version, currentVersion: __APP_VERSION__, notes: rel.body ?? null, date: rel.published_at ?? null };
    },
    download(onProgress) {
      return new Promise<void>((resolve, reject) => {
        const b = bridge();
        if (!apk || !b?.downloadUpdate) return reject(new Error(t('Chưa có bản cập nhật để tải.')));
        const onEvent = (e: Event) => {
          const d = (e as CustomEvent<UpdateEventDetail>).detail;
          if (d.state === 'progress') return onProgress(d.downloaded ?? 0, d.total ?? null);
          window.removeEventListener('piem-update', onEvent);
          if (d.state === 'done') resolve();
          else reject(new Error(t('Không tải được: {e}', { e: d.message ?? t('lỗi không rõ') })));
        };
        window.addEventListener('piem-update', onEvent);
        if (!b.downloadUpdate(apk.url, apk.sha256)) {
          window.removeEventListener('piem-update', onEvent);
          reject(new Error(t('Đang tải bản cập nhật khác.')));
        }
      });
    },
    async install() {
      const r = bridge()?.installUpdate?.();
      if (r === 'permission') {
        throw new Error(t('Bật "Cho phép từ nguồn này" cho PiEm trong trang vừa mở, quay lại rồi bấm Cài đặt lần nữa.'));
      }
      if (r !== 'started') throw new Error(t('Không thấy file cập nhật — hãy kiểm tra và tải lại.'));
    },
  };
};

const AUTO_KEY = 'piem.update.auto';

export class UpdateManager {
  readonly kind: UpdateKind;
  private readonly backend: Backend;
  private _state: UpdateState = { status: 'idle', info: null, progress: null, error: null, checkedAt: null };
  private readonly listeners = new Set<() => void>();

  constructor(backend: Backend = isAndroid ? androidBackend() : isTauri ? tauriBackend() : webBackend()) {
    this.backend = backend;
    this.kind = backend.kind;
  }

  get state(): UpdateState {
    return this._state;
  }

  /** Có bản mới chưa cài (để hiện chấm báo trên nút Cài đặt). */
  get hasUpdate(): boolean {
    return ['available', 'downloading', 'ready'].includes(this._state.status);
  }

  get autoCheck(): boolean {
    try {
      return localStorage.getItem(AUTO_KEY) !== '0';
    } catch {
      return true;
    }
  }

  setAutoCheck(on: boolean): void {
    try {
      localStorage.setItem(AUTO_KEY, on ? '1' : '0');
    } catch {
      // không lưu được thì thôi
    }
    this.emit();
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Kiểm tra khi mở app (nếu người dùng bật "Tự kiểm tra"). Lỗi mạng lúc này không làm phiền người dùng. */
  async startup(): Promise<void> {
    if (!this.autoCheck) return;
    await this.check(true);
  }

  async check(quiet = false): Promise<void> {
    if (['checking', 'downloading', 'installing'].includes(this._state.status)) return;
    if (!(await this.backend.configured().catch(() => false))) {
      this.set({ status: 'unconfigured', error: null });
      return;
    }
    this.set({ status: 'checking', error: null });
    try {
      const info = await this.backend.check();
      this.set({ status: info ? 'available' : 'uptodate', info, progress: null, checkedAt: Date.now() });
    } catch (err) {
      this.set({ status: quiet ? 'idle' : 'error', error: message(err), checkedAt: Date.now() });
    }
  }

  async download(): Promise<void> {
    if (this._state.status !== 'available') return;
    this.set({ status: 'downloading', progress: { downloaded: 0, total: null }, error: null });
    try {
      await this.backend.download((downloaded, total) => this.set({ progress: { downloaded, total } }));
      this.set({ status: 'ready' });
    } catch (err) {
      this.set({ status: 'available', progress: null, error: message(err) });
    }
  }

  async install(): Promise<void> {
    if (this._state.status !== 'ready') return;
    this.set({ status: 'installing', error: null });
    try {
      await this.backend.install();
      // Android: trình cài đặt hệ thống đã mở; người dùng có thể huỷ → để bấm cài lại được.
      if (this.kind === 'android') this.set({ status: 'ready' });
    } catch (err) {
      this.set({ status: 'ready', error: message(err) });
    }
  }

  private set(patch: Partial<UpdateState>): void {
    this._state = { ...this._state, ...patch };
    this.emit();
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
