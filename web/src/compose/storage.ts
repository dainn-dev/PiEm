// Lưu bài sáng tác trên máy (offline-first): IndexedDB 'piem-compose' (web, Android, cả webview Tauri).
// Không có IndexedDB (Safari riêng tư, bị chặn…) → lưu trong bộ nhớ + `store.error` để UI báo "bài chỉ giữ tới khi đóng trang".
//
// Kho (object store, khoá ngoài):
//   meta     id → PieceMeta (danh sách "Bài của tôi" đọc riêng, không phải nạp cả bài)
//   docs     id → Composition
//   backups  [id, savedAt] → Backup (tối đa 5 bản trước mỗi bài, cách nhau ≥ 10 phút)
//   base     id → string (JSON bản chung gần nhất với máy chủ — gộp 3 chiều khi đồng bộ)
// Thùng rác: softDelete đặt deletedAt; purgeExpired() xoá hẳn sau 30 ngày (gọi khi mở kho).

import { t } from '../i18n';
import { compositionId } from './ids';
import { CompositionFormatError, normalizeComposition } from './model';
import type { Composition } from './types';

const DB_NAME = 'piem-compose';
const DB_VERSION = 1;
type StoreName = 'meta' | 'docs' | 'backups' | 'base';
const STORES: StoreName[] = ['meta', 'docs', 'backups', 'base'];

export const MAX_BACKUPS = 5;
/** Bản lưu trước chỉ được giữ làm bản khôi phục nếu bản khôi phục gần nhất cũ hơn mức này (tự lưu 2 s / lần). */
export const BACKUP_INTERVAL_MS = 10 * 60 * 1000;
export const TRASH_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

export type SyncState = 'local' | 'pending' | 'synced' | 'conflict';

export interface PieceMeta {
  id: string;
  title: string;
  created: number;
  modified: number;
  /** null = chưa xoá; số = lúc chuyển vào thùng rác (ms). */
  deletedAt: number | null;
  noteCount: number;
  partCount: number;
  /** Có thay đổi chưa đẩy lên máy chủ. */
  dirty: boolean;
  /** Phiên bản trên máy chủ của bản chung gần nhất (đồng bộ). */
  rev?: number;
  syncState?: SyncState;
  /** Có lưu bản chung (getBase) — JSON nằm ở kho 'base' riêng để danh sách không phải nạp nó. */
  hasBase?: boolean;
  /** Lúc tạo bản khôi phục gần nhất. */
  lastBackup?: number;
  /** Bộ đếm lần ghi bài (tăng mỗi lần put) — lớp đồng bộ dùng để biết bài có bị sửa trong lúc đang đẩy không. */
  localSeq?: number;
}

export interface BackupInfo {
  id: string;
  savedAt: number;
  title: string;
  modified: number;
}

interface Backup extends BackupInfo {
  comp: Composition;
}

export interface SyncInfo {
  rev?: number;
  syncState?: SyncState;
  dirty?: boolean;
  /** JSON bản chung gần nhất (null = xoá). */
  baseJson?: string | null;
}

export interface ComposeStore {
  /** false = đang lưu trong bộ nhớ (mất khi đóng trang). */
  readonly persistent: boolean;
  /** Lý do không lưu được trên máy (đã dịch), nếu có. */
  readonly error?: string;
  list(opts?: { includeDeleted?: boolean; deletedOnly?: boolean }): Promise<PieceMeta[]>;
  getMeta(id: string): Promise<PieceMeta | null>;
  get(id: string): Promise<Composition | null>;
  /** Lưu bài (giữ bản trước làm bản khôi phục khi đến hạn hoặc `backup: true`). `dirty` mặc định true. */
  put(c: Composition, opts?: { backup?: boolean; dirty?: boolean }): Promise<PieceMeta>;
  backups(id: string): Promise<BackupInfo[]>;
  getBackup(id: string, savedAt: number): Promise<Composition | null>;
  softDelete(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  purge(id: string): Promise<void>;
  /** Xoá hẳn các bài trong thùng rác quá 30 ngày; trả số bài đã xoá. */
  purgeExpired(now?: number): Promise<number>;
  setSyncInfo(id: string, info: SyncInfo): Promise<void>;
  getBase(id: string): Promise<string | null>;
}

// ───────────────────────── Tầng khoá – giá trị ─────────────────────────

type Op = { store: StoreName; key: IDBValidKey; value: unknown } | { store: StoreName; key: IDBValidKey; del: true };

interface Backend {
  get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined>;
  getAll<T>(store: StoreName): Promise<T[]>;
  /** Các giá trị có khoá mảng [prefix, …]. */
  getByPrefix<T>(store: StoreName, prefix: string): Promise<T[]>;
  /** Nhiều thao tác trong một giao dịch. */
  write(ops: Op[]): Promise<void>;
}

const keyStr = (k: IDBValidKey): string => JSON.stringify(k);

class MemoryBackend implements Backend {
  private readonly data = new Map<StoreName, Map<string, { key: IDBValidKey; value: unknown }>>(STORES.map((s) => [s, new Map()]));
  async get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
    return structuredCopy(this.data.get(store)!.get(keyStr(key))?.value) as T | undefined;
  }
  async getAll<T>(store: StoreName): Promise<T[]> {
    return [...this.data.get(store)!.values()].map((e) => structuredCopy(e.value) as T);
  }
  async getByPrefix<T>(store: StoreName, prefix: string): Promise<T[]> {
    return [...this.data.get(store)!.values()]
      .filter((e) => Array.isArray(e.key) && e.key[0] === prefix)
      .map((e) => structuredCopy(e.value) as T);
  }
  async write(ops: Op[]): Promise<void> {
    for (const op of ops) {
      const m = this.data.get(op.store)!;
      if ('del' in op) m.delete(keyStr(op.key));
      else m.set(keyStr(op.key), { key: op.key, value: structuredCopy(op.value) });
    }
  }
}

function structuredCopy<T>(v: T): T {
  if (v === undefined) return v;
  return typeof structuredClone === 'function' ? structuredClone(v) : (JSON.parse(JSON.stringify(v)) as T);
}

const req = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

class IdbBackend implements Backend {
  private readonly db: IDBDatabase;
  constructor(db: IDBDatabase) {
    this.db = db;
  }
  async get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
    return req(this.db.transaction(store).objectStore(store).get(key)) as Promise<T | undefined>;
  }
  async getAll<T>(store: StoreName): Promise<T[]> {
    return req(this.db.transaction(store).objectStore(store).getAll()) as Promise<T[]>;
  }
  async getByPrefix<T>(store: StoreName, prefix: string): Promise<T[]> {
    const range = IDBKeyRange.bound([prefix, -Infinity], [prefix, Infinity]);
    return req(this.db.transaction(store).objectStore(store).getAll(range)) as Promise<T[]>;
  }
  write(ops: Op[]): Promise<void> {
    if (!ops.length) return Promise.resolve();
    const stores = [...new Set(ops.map((o) => o.store))];
    const tx = this.db.transaction(stores, 'readwrite');
    for (const op of ops) {
      const s = tx.objectStore(op.store);
      if ('del' in op) s.delete(op.key);
      else s.put(op.value, op.key);
    }
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB: giao dịch bị huỷ'));
    });
  }
}

function openIdb(timeoutMs = 4000): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let idb: IDBFactory | undefined;
    try {
      idb = globalThis.indexedDB;
    } catch (e) {
      reject(e);
      return;
    }
    if (!idb) {
      reject(new Error('IndexedDB không có'));
      return;
    }
    const timer = setTimeout(() => reject(new Error('IndexedDB không phản hồi')), timeoutMs);
    let r: IDBOpenDBRequest;
    try {
      r = idb.open(DB_NAME, DB_VERSION);
    } catch (e) {
      clearTimeout(timer);
      reject(e);
      return;
    }
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    r.onsuccess = () => {
      clearTimeout(timer);
      resolve(r.result);
    };
    r.onerror = () => {
      clearTimeout(timer);
      reject(r.error);
    };
    r.onblocked = () => {
      clearTimeout(timer);
      reject(new Error('IndexedDB bị chặn bởi tab khác'));
    };
  });
}

// ───────────────────────── Kho bài ─────────────────────────

function countNotes(c: Composition): number {
  let n = 0;
  for (const p of c.parts) n += p.notes.length;
  return n;
}

class Store implements ComposeStore {
  readonly persistent: boolean;
  readonly error?: string;
  private readonly be: Backend;

  constructor(be: Backend, persistent: boolean, error?: string) {
    this.be = be;
    this.persistent = persistent;
    if (error) this.error = error;
  }

  async list(opts: { includeDeleted?: boolean; deletedOnly?: boolean } = {}): Promise<PieceMeta[]> {
    const all = await this.be.getAll<PieceMeta>('meta');
    return all
      .filter((m) => (opts.deletedOnly ? m.deletedAt != null : opts.includeDeleted || m.deletedAt == null))
      .sort((a, b) => b.modified - a.modified);
  }

  async getMeta(id: string): Promise<PieceMeta | null> {
    return (await this.be.get<PieceMeta>('meta', id)) ?? null;
  }

  async get(id: string): Promise<Composition | null> {
    const raw = await this.be.get<unknown>('docs', id);
    if (raw === undefined) return null;
    return normalizeComposition(raw);
  }

  async put(c: Composition, opts: { backup?: boolean; dirty?: boolean } = {}): Promise<PieceMeta> {
    const now = Date.now();
    const prev = await this.getMeta(c.id);
    const ops: Op[] = [];
    let lastBackup = prev?.lastBackup;
    if (prev && (opts.backup || !lastBackup || now - lastBackup >= BACKUP_INTERVAL_MS)) {
      const old = await this.be.get<Composition>('docs', c.id);
      if (old) {
        const b: Backup = { id: c.id, savedAt: now, title: old.title, modified: old.modified, comp: old };
        ops.push({ store: 'backups', key: [c.id, now], value: b });
        lastBackup = now;
        const existing = await this.be.getByPrefix<Backup>('backups', c.id);
        existing.sort((x, y) => y.savedAt - x.savedAt);
        for (const e of existing.slice(MAX_BACKUPS - 1)) ops.push({ store: 'backups', key: [c.id, e.savedAt], del: true });
      }
    }
    const meta: PieceMeta = {
      ...(prev ?? {}),
      id: c.id,
      title: c.title,
      created: c.created,
      modified: c.modified,
      deletedAt: prev?.deletedAt ?? null,
      noteCount: countNotes(c),
      partCount: c.parts.length,
      dirty: opts.dirty ?? true,
      localSeq: (prev?.localSeq ?? 0) + 1,
    };
    if (lastBackup) meta.lastBackup = lastBackup;
    if (meta.dirty && meta.syncState === 'synced') meta.syncState = 'pending';
    ops.push({ store: 'docs', key: c.id, value: c }, { store: 'meta', key: c.id, value: meta });
    await this.be.write(ops);
    return meta;
  }

  async backups(id: string): Promise<BackupInfo[]> {
    const all = await this.be.getByPrefix<Backup>('backups', id);
    return all.map(({ id, savedAt, title, modified }) => ({ id, savedAt, title, modified })).sort((a, b) => b.savedAt - a.savedAt);
  }

  async getBackup(id: string, savedAt: number): Promise<Composition | null> {
    const b = await this.be.get<Backup>('backups', [id, savedAt]);
    return b ? normalizeComposition(b.comp) : null;
  }

  private async patchMeta(id: string, patch: Partial<PieceMeta>): Promise<void> {
    const m = await this.getMeta(id);
    if (!m) return;
    await this.be.write([{ store: 'meta', key: id, value: { ...m, ...patch } }]);
  }

  softDelete(id: string): Promise<void> {
    return this.patchMeta(id, { deletedAt: Date.now(), dirty: true });
  }

  restore(id: string): Promise<void> {
    return this.patchMeta(id, { deletedAt: null, dirty: true });
  }

  async purge(id: string): Promise<void> {
    const backups = await this.be.getByPrefix<Backup>('backups', id);
    await this.be.write([
      { store: 'docs', key: id, del: true },
      { store: 'meta', key: id, del: true },
      { store: 'base', key: id, del: true },
      ...backups.map((b): Op => ({ store: 'backups', key: [id, b.savedAt], del: true })),
    ]);
  }

  async purgeExpired(now = Date.now()): Promise<number> {
    const expired = (await this.list({ deletedOnly: true })).filter((m) => now - (m.deletedAt ?? now) > TRASH_DAYS * DAY);
    for (const m of expired) await this.purge(m.id);
    return expired.length;
  }

  async setSyncInfo(id: string, info: SyncInfo): Promise<void> {
    const m = await this.getMeta(id);
    if (!m) return;
    const next: PieceMeta = { ...m };
    if (info.rev !== undefined) next.rev = info.rev;
    if (info.syncState !== undefined) next.syncState = info.syncState;
    if (info.dirty !== undefined) next.dirty = info.dirty;
    const ops: Op[] = [];
    if (info.baseJson !== undefined) {
      next.hasBase = info.baseJson !== null;
      ops.push(info.baseJson === null ? { store: 'base', key: id, del: true } : { store: 'base', key: id, value: info.baseJson });
    }
    ops.push({ store: 'meta', key: id, value: next });
    await this.be.write(ops);
  }

  async getBase(id: string): Promise<string | null> {
    return (await this.be.get<string>('base', id)) ?? null;
  }
}

let opening: Promise<ComposeStore> | null = null;

/**
 * Mở kho (một lần cho cả app). Không mở được IndexedDB → kho trong bộ nhớ, `persistent = false`, `error` = thông báo.
 * Dọn thùng rác quá hạn khi mở.
 */
export function openComposeStore(): Promise<ComposeStore> {
  opening ??= (async () => {
    let store: Store;
    try {
      store = new Store(new IdbBackend(await openIdb()), true);
    } catch {
      store = new Store(
        new MemoryBackend(),
        false,
        t('Trình duyệt không cho lưu bài trên máy (IndexedDB bị chặn, vd. cửa sổ ẩn danh) — bài chỉ giữ tới khi đóng trang'),
      );
    }
    try {
      await store.purgeExpired();
    } catch {
      // dọn thùng rác lỗi không chặn việc mở kho
    }
    return store;
  })();
  return opening;
}

/** Kho trong bộ nhớ (test, chế độ xem bài chia sẻ). */
export function memoryComposeStore(): ComposeStore {
  return new Store(new MemoryBackend(), false);
}

// ───────────────────────── Tự lưu ─────────────────────────

export interface AutosaverOptions {
  /** Gộp các lần sửa trong khoảng này (ms), mặc định 2000. */
  delay?: number;
  onSaved?: (meta: PieceMeta) => void;
  onError?: (e: unknown) => void;
}

/**
 * Tự lưu: schedule(c) sau mỗi lần sửa (gộp 2 s); flush ngay khi trang bị ẩn (visibilitychange) hoặc đóng (pagehide).
 * Các lần ghi nối tiếp nhau (không ghi chồng). dispose() lưu nốt rồi gỡ sự kiện.
 */
export class Autosaver {
  private readonly store: ComposeStore;
  private readonly delay: number;
  private readonly opts: AutosaverOptions;
  private pendingComp: Composition | null = null;
  private lastSaved: Composition | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();
  private readonly onHide = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'hidden') void this.flush();
  };

  constructor(store: ComposeStore, opts: AutosaverOptions = {}) {
    this.store = store;
    this.delay = opts.delay ?? 2000;
    this.opts = opts;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onHide);
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.onHide);
  }

  /** Còn thay đổi chưa ghi. */
  get pending(): boolean {
    return this.pendingComp !== null;
  }

  /** Đánh dấu bài đã được lưu sẵn (vừa mở từ kho) để không ghi lại vô ích. */
  markSaved(c: Composition): void {
    this.lastSaved = c;
    if (this.pendingComp === c) this.pendingComp = null;
  }

  schedule(c: Composition): void {
    if (c === this.lastSaved) return;
    this.pendingComp = c;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delay);
  }

  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const c = this.pendingComp;
    if (!c) return this.chain;
    this.pendingComp = null;
    this.chain = this.chain.then(async () => {
      try {
        const meta = await this.store.put(c);
        this.lastSaved = c;
        this.opts.onSaved?.(meta);
      } catch (e) {
        // Ghi lỗi → giữ lại để lần sau thử tiếp (nếu chưa có bản mới hơn).
        this.pendingComp ??= c;
        this.opts.onError?.(e);
      }
    });
    return this.chain;
  }

  async dispose(): Promise<void> {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onHide);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onHide);
    await this.flush();
  }
}

// ───────────────────────── Tệp .piem ─────────────────────────

export const PIEM_EXT = '.piem';
export const PIEM_MIME = 'application/x-piem';

async function pipeBytes(
  data: Uint8Array,
  stream: { readable: ReadableStream<Uint8Array>; writable: WritableStream<BufferSource> },
): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** Bài → tệp .piem: JSON (định dạng Composition) nén gzip; trình duyệt không có CompressionStream → JSON thường. */
export async function exportPiem(c: Composition): Promise<Blob> {
  const json = new TextEncoder().encode(JSON.stringify(c));
  if (typeof CompressionStream === 'undefined') return new Blob([json], { type: PIEM_MIME });
  const gz = await pipeBytes(json, new CompressionStream('gzip'));
  return new Blob([gz as BlobPart], { type: PIEM_MIME });
}

/** Tên tệp gợi ý từ tên bài. */
export function piemFileName(c: Composition): string {
  const base = (c.title || 'piem').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 80) || 'piem';
  return base + PIEM_EXT;
}

/**
 * Đọc tệp .piem (gzip hoặc JSON thường) → Composition đã chuẩn hoá. Ném CompositionFormatError (thông báo đã dịch) nếu hỏng /
 * bản mới hơn. `newId`: cấp id mới + created / modified = bây giờ (nhập như một bài mới, tránh đè bài cùng id).
 */
export async function importPiem(data: Blob | ArrayBuffer | Uint8Array, opts: { newId?: boolean } = {}): Promise<Composition> {
  let bytes: Uint8Array =
    data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(await data.arrayBuffer());
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined')
      throw new CompositionFormatError('invalid', t('Trình duyệt này không giải nén được tệp .piem'));
    try {
      bytes = await pipeBytes(bytes, new DecompressionStream('gzip'));
    } catch {
      throw new CompositionFormatError('invalid', t('Tệp .piem hỏng (không giải nén được)'));
    }
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new CompositionFormatError('invalid', t('Tệp .piem hỏng (không đọc được JSON)'));
  }
  const c = normalizeComposition(json);
  if (opts.newId) {
    const now = Date.now();
    c.id = compositionId();
    c.created = now;
    c.modified = now;
  }
  return c;
}
