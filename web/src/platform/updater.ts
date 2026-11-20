// Cập nhật phần mềm.
// - Desktop (Tauri): lệnh Rust update_* (tauri-plugin-updater: tải gói cài đã ký, kiểm chữ ký, cài, mở lại).
// - Web: so mã build trong /version.json (sinh khi `vite build`) với bản đang chạy → tải lại trang.
// UpdateManager giữ trạng thái chung cho nút Cài đặt (chấm báo) và mục "Thông tin & cập nhật".
import { isAndroid, isTauri } from '.';

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes?: string | null;
  date?: string | null;
}

/** desktop: tự cập nhật · web: tải lại trang · android: cài APK mới (chưa có kênh tự cập nhật). */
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

const tauriBackend = (): Backend => ({
  kind: 'desktop',
  async configured() {
    const { invoke } = await import('@tauri-apps/api/core');
    return (await invoke<{ configured: boolean }>('update_config')).configured;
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
    if (!res.ok) throw new Error(`Không đọc được /version.json (HTTP ${res.status})`);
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

const androidBackend = (): Backend => ({
  kind: 'android',
  async configured() {
    return false;
  },
  async check() {
    return null;
  },
  async download() {},
  async install() {},
});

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
