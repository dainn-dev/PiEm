// Kho nội dung học của app: mục lục (khoá học, bài học, bài hát) + các gói thân bài.
//
// Nguồn, theo thứ tự ưu tiên:
//   1. bundled.json — đóng sẵn trong app: mục lục + mọi gói MIỄN PHÍ (scripts/cms.mjs build). Gói Pro không bao giờ
//      nằm trong bản build.
//   2. IndexedDB `piem-content` — mục lục mới hơn và các gói đã tải (cả gói Pro đã tải khi còn quyền).
//   3. Máy chủ: GET /api/content/catalog (công khai), GET /api/content/packs/{id} (gói Pro cần phiên + quyền Pro).
// Mục lục mới về → gói đã có trên máy mà đổi sha thì tải lại nền (lỗi thì giữ bản cũ). Gói chưa có được tải khi cần
// (`ensure`): mở bài học / bài hát. Mọi thay đổi tăng `version` và báo `onChange` → giao diện vẽ lại.
import { useSyncExternalStore } from 'react';
import { getContentCatalog, getContentPack, isApiError } from '../account/api';
import { t } from '../i18n';
import bundled from './bundled.json';
import type { Catalog, CatLesson, CatSong, LessonBody, Pack, Release, SongBody } from './schema';

export type ContentErrorKind = 'locked' | 'signin' | 'offline' | 'missing';

export class ContentError extends Error {
  constructor(
    readonly kind: ContentErrorKind,
    message: string,
  ) {
    super(message);
  }
}

interface Stored {
  sha: string;
  pack: Pack;
  /** Gói tải về (không phải đóng sẵn) — dọn được. */
  downloaded: boolean;
  size: number;
}

const DB_NAME = 'piem-content';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('packs')) db.createObjectStore('packs');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idb<T>(db: IDBDatabase | null, store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    if (!db) return resolve(null);
    try {
      const req = fn(db.transaction(store, mode).objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export interface ContentInfo {
  version: string;
  built: string;
  packs: number;
  downloaded: number;
  downloadedBytes: number;
}

class ContentStore {
  catalog: Catalog;
  /** Tăng mỗi lần đổi (giao diện, bộ nhớ đệm của courses() / pathSteps()). */
  version = 1;
  private packs = new Map<string, Stored>();
  private listeners = new Set<() => void>();
  private db: Promise<IDBDatabase | null> | null = null;
  private inflight = new Map<string, Promise<void>>();

  constructor(base: Release) {
    this.catalog = base.catalog;
    for (const p of base.packs) {
      const info = base.catalog.packs.find((x) => x.id === p.id);
      this.packs.set(p.id, { sha: info?.sha ?? '', pack: p, downloaded: false, size: info?.size ?? 0 });
    }
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    this.version++;
    for (const cb of this.listeners) cb();
  }

  private database(): Promise<IDBDatabase | null> {
    this.db ??= openDb();
    return this.db;
  }

  // ---------------------------------------------------------------- đọc

  songBody(meta: CatSong): SongBody | undefined {
    return this.packs.get(meta.pack)?.pack.songs?.[meta.id];
  }

  lessonBody(lesson: CatLesson): LessonBody | undefined {
    return this.packs.get(lesson.pack)?.pack.lessons?.[lesson.id];
  }

  packInfo(id: string) {
    return this.catalog.packs.find((p) => p.id === id);
  }

  /** Gói có trên máy và đúng phiên bản của mục lục. */
  hasPack(id: string): boolean {
    const have = this.packs.get(id);
    const want = this.packInfo(id);
    return !!have && (!want || have.sha === want.sha);
  }

  info(): ContentInfo {
    let downloaded = 0;
    let bytes = 0;
    for (const p of this.packs.values())
      if (p.downloaded) {
        downloaded++;
        bytes += p.size;
      }
    return { version: this.catalog.version, built: this.catalog.built, packs: this.catalog.packs.length, downloaded, downloadedBytes: bytes };
  }

  // ---------------------------------------------------------------- nạp / cập nhật

  /** Nạp mục lục + gói đã lưu ở máy, rồi hỏi máy chủ bản mới (không ném). */
  async init(): Promise<void> {
    const db = await this.database();
    const saved = await idb<Catalog>(db, 'meta', 'readonly', (s) => s.get('catalog') as IDBRequest<Catalog>);
    let changed = false;
    if (saved && saved.built > this.catalog.built) {
      this.catalog = saved;
      changed = true;
    }
    const keys = (await idb<IDBValidKey[]>(db, 'packs', 'readonly', (s) => s.getAllKeys())) ?? [];
    for (const key of keys) {
      const rec = await idb<Stored>(db, 'packs', 'readonly', (s) => s.get(key) as IDBRequest<Stored>);
      if (!rec) continue;
      const want = this.packInfo(String(key));
      const cur = this.packs.get(String(key));
      // Bản đóng sẵn đúng phiên bản thì ưu tiên; không thì lấy bản đã lưu (kể cả cũ hơn — còn hơn không có).
      if (cur && want && cur.sha === want.sha) continue;
      this.packs.set(String(key), { ...rec, downloaded: true });
      changed = true;
    }
    if (changed) this.emit();
    void this.refresh();
  }

  /** Hỏi máy chủ mục lục mới; có thì lưu và tải lại nền các gói đã có trên máy mà đổi phiên bản. */
  async refresh(): Promise<boolean> {
    let next: Catalog;
    try {
      next = await getContentCatalog();
    } catch {
      return false;
    }
    if (!next || typeof next !== 'object' || !Array.isArray(next.courses) || next.version === this.catalog.version) return false;
    if (next.built < this.catalog.built) return false;
    this.catalog = next;
    const db = await this.database();
    await idb(db, 'meta', 'readwrite', (s) => s.put(next, 'catalog'));
    this.emit();
    const stale = [...this.packs.keys()].filter((id) => !this.hasPack(id) && this.packInfo(id));
    await Promise.allSettled(stale.map((id) => this.download(id)));
    return true;
  }

  /** Bảo đảm có đủ các gói (tải cái còn thiếu). Ném ContentError nếu thiếu quyền / mất mạng. */
  async ensure(ids: string[]): Promise<void> {
    const missing = [...new Set(ids)].filter((id) => !this.hasPack(id));
    await Promise.all(missing.map((id) => this.download(id)));
  }

  private download(id: string): Promise<void> {
    const running = this.inflight.get(id);
    if (running) return running;
    const job = (async () => {
      const info = this.packInfo(id);
      if (!info) throw new ContentError('missing', t('Không tìm thấy nội dung "{id}".', { id }));
      let pack: Pack;
      try {
        pack = await getContentPack(id);
      } catch (err) {
        // Còn bản cũ trên máy → vẫn dùng được, không báo lỗi.
        if (this.packs.has(id)) return;
        if (isApiError(err) && err.status === 401) throw new ContentError('signin', t('Đăng nhập để tải nội dung Pro.'));
        if (isApiError(err) && err.status === 403) throw new ContentError('locked', t('Nội dung này thuộc gói Pro.'));
        if (isApiError(err) && err.status === 0) throw new ContentError('offline', t('Chưa tải được nội dung — kiểm tra kết nối mạng.'));
        throw new ContentError('missing', err instanceof Error ? err.message : String(err));
      }
      const rec: Stored = { sha: info.sha, pack, downloaded: true, size: info.size };
      this.packs.set(id, rec);
      const db = await this.database();
      await idb(db, 'packs', 'readwrite', (s) => s.put(rec, id));
      this.emit();
    })().finally(() => this.inflight.delete(id));
    this.inflight.set(id, job);
    return job;
  }

  /** Xoá các gói đã tải (giữ gói đóng sẵn, giữ tiến độ học). Trả về số byte giải phóng. */
  async clearDownloaded(): Promise<number> {
    const freed = this.info().downloadedBytes;
    const db = await this.database();
    await idb(db, 'packs', 'readwrite', (s) => s.clear());
    for (const [id, rec] of [...this.packs]) if (rec.downloaded) this.packs.delete(id);
    for (const p of (bundled as unknown as Release).packs) {
      if (!this.packs.has(p.id)) {
        const info = (bundled as unknown as Release).catalog.packs.find((x) => x.id === p.id);
        this.packs.set(p.id, { sha: info?.sha ?? '', pack: p, downloaded: false, size: info?.size ?? 0 });
      }
    }
    this.emit();
    return freed;
  }
}

export const contentStore = new ContentStore(bundled as unknown as Release);

/** Vẽ lại khi kho nội dung đổi. */
export function useContentVersion(): number {
  return useSyncExternalStore(
    (cb) => contentStore.onChange(cb),
    () => contentStore.version,
  );
}
