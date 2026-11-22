// Đồng bộ bài sáng tác với máy chủ PiEm (offline-first, E6). Bài luôn lưu trên máy trước (storage.ts); lớp này chỉ
// chạy khi đã đăng nhập + có mạng:
//
//   - Đẩy: bài `dirty` được đẩy sau 5 s kể từ lần sửa cuối (notifyLocalChange), hoặc ở lượt kéo định kỳ.
//     PUT /api/pieces/:id với baseRev = rev của bản chung gần nhất. 409 → gộp 3 chiều (merge3 của piano-core:
//     base = bản chung đã lưu ở kho 'base', local, remote) rồi PUT lại. Gộp có xung đột → bản THUA được lưu thành bài
//     mới "<tên> (Bản xung đột)" trên máy (rồi cũng được đồng bộ như bài thường).
//   - Kéo: khi khởi động / đăng nhập, khi trang hiện lại (visibilitychange), khi có mạng lại, và mỗi 60 s:
//     GET /api/pieces → bài mới trên máy chủ thì tải về; rev máy chủ mới hơn mà máy không sửa gì thì thay bằng bản máy
//     chủ; máy cũng đã sửa thì để lượt đẩy gộp (409).
//   - Xoá mềm hai chiều: xoá trên máy (store.softDelete → dirty) → DELETE trên máy chủ (người được mời: rời bài);
//     máy chủ báo `deleted` mà máy không sửa gì → chuyển vào thùng rác trên máy; khôi phục ở một phía (PUT) → phía kia
//     thấy rev tăng → khôi phục + tải bản mới.
//   - Nhiều tab: mỗi lượt đồng bộ giữ khoá navigator.locks 'piem-compose-sync' (nếu có) để hai tab không đẩy chồng.
//
// Bài đang mở trong trình soạn: controller đăng ký setEditorHooks({ flush, onPieceUpdated }) để lớp này (1) ghi nốt
// bản đang sửa xuống kho trước khi đọc / ghi bài đó và (2) báo khi bài bị thay từ máy chủ (gộp / tải về / xoá) để
// controller gọi history.replace(c) + autosaver.markSaved(c). Xem apiNotes của phần đồng bộ.

import { useSyncExternalStore } from 'react';
import * as accountApi from '../account/api';
import { ApiError } from '../account/api';
import type { PieceDoc, PieceMeta as RemoteMeta, PutResult } from '../account/types';
import { getSession, onSessionChange, type SessionState } from '../account/session';
import { merge3 as coreMerge3, type MergeResult } from '../core/compose';
import { t } from '../i18n';
import { compositionId } from './ids';
import { normalizeComposition } from './model';
import { openComposeStore, type ComposeStore, type PieceMeta } from './storage';
import type { Composition } from './types';

// ───────────────────────── Kiểu công khai ─────────────────────────

/**
 * Trạng thái đồng bộ một bài:
 * - 'local'    chưa đăng nhập / đồng bộ tắt — bài chỉ ở máy này;
 * - 'synced'   giống bản trên máy chủ;
 * - 'pending'  có thay đổi đang chờ đẩy;
 * - 'offline'  có thay đổi nhưng mất mạng / máy chủ không chạy (sẽ đẩy khi có mạng);
 * - 'error'    máy chủ từ chối (bài quá lớn, quá số bài, không có quyền…) — xem `errorOf(id)`;
 * - 'conflict' vừa gộp có xung đột, đã tạo "Bản xung đột" (hết khi sửa tiếp và đẩy xong, hoặc acknowledgeConflict).
 */
export type PieceSyncStatus = 'local' | 'synced' | 'pending' | 'offline' | 'error' | 'conflict';

/** Trạng thái tổng của lớp đồng bộ. */
export type SyncStatus =
  /** Chưa đăng nhập: không đồng bộ, bài vẫn lưu trên máy. */
  | 'signedOut'
  /** Đã đồng bộ xong lượt gần nhất. */
  | 'idle'
  | 'syncing'
  /** Mất mạng / máy chủ không chạy (502/503/504). */
  | 'offline'
  /** Lượt gần nhất có lỗi khác (xem `error`). */
  | 'error';

export interface SyncState {
  status: SyncStatus;
  /** Lúc kéo danh sách thành công gần nhất (ms), null = chưa. */
  lastSync: number | null;
  /** Số bài còn thay đổi chưa đẩy. */
  pending: number;
  /** Số bài đang ở trạng thái 'conflict'. */
  conflicts: number;
  /** Thông báo lỗi (đã dịch hoặc câu của máy chủ) khi status = 'error' / 'offline'. */
  error: string | null;
}

/** Lý do một bài bị thay từ phía đồng bộ. */
export type PieceUpdateReason =
  /** Bài mới trên máy chủ vừa tải về. */
  | 'new'
  /** Bản máy chủ mới hơn, máy không sửa gì → thay. */
  | 'pull'
  /** Gộp 3 chiều với bản máy chủ. */
  | 'merge'
  /** Máy chủ báo đã xoá → chuyển vào thùng rác trên máy. */
  | 'deleted'
  /** Máy chủ khôi phục → bỏ khỏi thùng rác. */
  | 'restored';

export interface PieceUpdate {
  id: string;
  reason: PieceUpdateReason;
  /** Bản mới trên máy (null với 'deleted'). */
  composition: Composition | null;
  /** 'merge' có xung đột: id bài "Bản xung đột" vừa tạo (chứa phía thua). */
  conflictCopyId?: string;
}

export interface EditorHooks {
  /** Ghi bản đang sửa xuống kho ngay (vd `() => autosaver.flush()`); id = bài sắp đọc / ghi. */
  flush?: (id: string) => Promise<void> | void;
  /** Bài bị thay từ phía đồng bộ — nếu là bài đang mở: history.replace(c) + autosaver.markSaved(c). */
  onPieceUpdated?: (u: PieceUpdate) => void;
}

/** Các hàm API cần dùng (mặc định: web/src/account/api.ts) — thay được khi test. */
export interface SyncApi {
  listPieces(since?: number): Promise<RemoteMeta[]>;
  getPiece(id: string): Promise<PieceDoc>;
  putPiece(id: string, baseRev: number, data: Composition): Promise<PutResult<Composition>>;
  deletePiece(id: string): Promise<void>;
  removeCollaborator(id: string, email: string): Promise<void>;
}

/** Nguồn trạng thái đăng nhập (mặc định: web/src/account/session.ts). */
export interface SyncSession {
  get(): SessionState;
  onChange(fn: (s: SessionState) => void): () => void;
}

export interface SyncDeps {
  /** Kho bài trên máy; mặc định openComposeStore() (mở lười khi đăng nhập lần đầu). */
  storage?: ComposeStore | Promise<ComposeStore> | (() => Promise<ComposeStore>);
  api?: SyncApi;
  session?: SyncSession;
  /** Gộp 3 chiều (mặc định merge3 của piano-core qua WASM). */
  merge3?: (base: Composition, local: Composition, remote: Composition) => Promise<MergeResult>;
  /** Gộp các lần sửa trong khoảng này trước khi đẩy (ms), mặc định 5000. */
  pushDelay?: number;
  /** Kéo danh sách định kỳ (ms), mặc định 60000. */
  pullInterval?: number;
  /** Không gắn sự kiện trình duyệt / hẹn giờ định kỳ (test). */
  manual?: boolean;
}

export interface ComposeSync {
  readonly state: SyncState;
  /** Trạng thái một bài (theo PieceMeta của kho; gọi lại sau onChange). */
  statusOf(id: string): PieceSyncStatus;
  /** Lỗi gần nhất của một bài ('error'), null nếu không có. */
  errorOf(id: string): string | null;
  /** Trạng thái mọi bài đã biết (id → trạng thái). */
  statuses(): ReadonlyMap<string, PieceSyncStatus>;
  /** Theo dõi trạng thái tổng + từng bài; trả hàm huỷ. */
  onChange(fn: (s: SyncState) => void): () => void;
  /** Theo dõi bài bị thay từ phía đồng bộ; trả hàm huỷ. */
  onPieceUpdated(fn: (u: PieceUpdate) => void): () => void;
  /** Controller trình soạn đăng ký (gọi lại thì thay); trả hàm huỷ đăng ký. */
  setEditorHooks(hooks: EditorHooks): () => void;
  /** Báo bài vừa được lưu trên máy (Autosaver onSaved / softDelete / restore / tạo bài) → đẩy sau pushDelay. */
  notifyLocalChange(id?: string): void;
  /** Kéo + đẩy ngay (nút "Đồng bộ ngay"). Không ném; kết quả ở `state`. */
  syncNow(): Promise<void>;
  /**
   * Đảm bảo bài đã có trên máy chủ và bản mới nhất đã đẩy lên (Chia sẻ cần). Trả rev trên máy chủ.
   * Ném ApiError (chưa đăng nhập: status 401; mất mạng: status 0) hoặc Error (bài không có trên máy).
   */
  ensureUploaded(id: string): Promise<number>;
  /** Bỏ dấu 'conflict' của một bài (người dùng đã xem "Bản xung đột"). */
  acknowledgeConflict(id: string): void;
  /** Gỡ sự kiện / hẹn giờ. */
  dispose(): void;
}

// ───────────────────────── Tiện ích ─────────────────────────

const CONFLICTS_KEY = 'piem.sync.conflicts';
const LOCK_NAME = 'piem-compose-sync';
const MAX_MERGE_ROUNDS = 4;
const USER_KEY = 'piem.sync.user';
/** 403 của PUT khi id bài đã thuộc tài khoản khác (khác 403 "quá số bài"). */
const OTHER_OWNER_RE = /thuộc về người khác|belongs to/i;

function loadLastUser(): string | null {
  try {
    return localStorage.getItem(USER_KEY);
  } catch {
    return null;
  }
}

function saveLastUser(id: string): void {
  try {
    localStorage.setItem(USER_KEY, id);
  } catch {
    // bỏ qua
  }
}

type ConflictMark = { copyId: string; at: number };

function loadConflicts(): Record<string, ConflictMark> {
  try {
    const raw = localStorage.getItem(CONFLICTS_KEY);
    const o = raw ? (JSON.parse(raw) as unknown) : null;
    return o && typeof o === 'object' ? (o as Record<string, ConflictMark>) : {};
  } catch {
    return {};
  }
}

function saveConflicts(m: Record<string, ConflictMark>): void {
  try {
    if (Object.keys(m).length) localStorage.setItem(CONFLICTS_KEY, JSON.stringify(m));
    else localStorage.removeItem(CONFLICTS_KEY);
  } catch {
    // không lưu được thì thôi (chỉ là dấu hiển thị)
  }
}

function online(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function errMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return String(e);
}

/** Chạy `fn` trong khoá giữa các tab (Web Locks); trình duyệt không có thì chạy luôn. */
async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks?.request) return fn();
  return locks.request(LOCK_NAME, () => fn()) as Promise<T>;
}

/**
 * Bản chung thay thế khi máy không có bản chung (bài tạo ở hai nơi cùng id, mất bản chung…): giữ đầu bài + thuộc tính
 * bè của máy chủ nhưng bỏ hết nốt / chú thích → gộp thành hợp hai phía (không mất nốt nào).
 */
export function emptyBaseFor(local: Composition, remote: Composition): Composition {
  const localIds = new Set(local.parts.map((p) => p.id));
  return {
    ...remote,
    parts: remote.parts
      .filter((p) => localIds.has(p.id))
      .map((p) => ({ ...p, notes: [], ...(p.pedal ? { pedal: [] } : {}), ...(p.dynamics ? { dynamics: [] } : {}) })),
    marks: [],
  };
}

/** Bài "Bản xung đột": nội dung phía thua, id mới, tên có hậu tố. */
export function conflictCopy(loser: Composition, now = Date.now()): Composition {
  return {
    ...structuredCloneSafe(loser),
    id: compositionId(),
    title: t('{title} (Bản xung đột)', { title: loser.title || t('Bài không tên') }),
    created: now,
    modified: now,
  };
}

function structuredCloneSafe<T>(v: T): T {
  return typeof structuredClone === 'function' ? structuredClone(v) : (JSON.parse(JSON.stringify(v)) as T);
}

function parseComp(json: string | null): Composition | null {
  if (!json) return null;
  try {
    return normalizeComposition(JSON.parse(json));
  } catch {
    return null;
  }
}

const defaultApi: SyncApi = {
  listPieces: (since) => accountApi.listPieces(since),
  getPiece: (id) => accountApi.getPiece(id),
  putPiece: (id, rev, data) => accountApi.putPiece(id, rev, data),
  deletePiece: (id) => accountApi.deletePiece(id),
  removeCollaborator: (id, email) => accountApi.removeCollaborator(id, email),
};

const defaultSession: SyncSession = { get: getSession, onChange: onSessionChange };

// ───────────────────────── Lớp đồng bộ ─────────────────────────

/** Tạo lớp đồng bộ. Thường dùng startComposeSync() (một bản cho cả app) thay vì gọi trực tiếp. */
export function createSync(deps: SyncDeps = {}): ComposeSync {
  const api = deps.api ?? defaultApi;
  const session = deps.session ?? defaultSession;
  const merge = deps.merge3 ?? coreMerge3;
  const pushDelay = deps.pushDelay ?? 5000;
  const pullInterval = deps.pullInterval ?? 60_000;

  let storePromise: Promise<ComposeStore> | null = null;
  const getStore = (): Promise<ComposeStore> => {
    if (!storePromise) {
      const s = deps.storage;
      storePromise = typeof s === 'function' ? s() : s ? Promise.resolve(s) : openComposeStore();
    }
    return storePromise;
  };

  let state: SyncState = { status: session.get().status === 'signedIn' ? 'idle' : 'signedOut', lastSync: null, pending: 0, conflicts: 0, error: null };
  let metas = new Map<string, PieceMeta>();
  const errors = new Map<string, string>();
  let conflicts = loadConflicts();
  const listeners = new Set<(s: SyncState) => void>();
  const updateListeners = new Set<(u: PieceUpdate) => void>();
  let hooks: EditorHooks = {};
  let disposed = false;

  let pushTimer: ReturnType<typeof setTimeout> | null = null;
  let pullTimer: ReturnType<typeof setInterval> | null = null;
  let running: Promise<void> | null = null;
  let rerun: { pull: boolean } | null = null;
  let netOffline = false;

  const signedIn = () => session.get().status === 'signedIn';

  function emit(): void {
    for (const fn of listeners) fn(state);
  }

  function setState(patch: Partial<SyncState>): void {
    state = { ...state, ...patch };
    emit();
  }

  function recount(): void {
    let pending = 0;
    for (const m of metas.values()) if (m.dirty && (m.deletedAt == null || m.rev)) pending++;
    const nConf = Object.keys(conflicts).filter((id) => metas.has(id)).length;
    state = { ...state, pending, conflicts: nConf };
  }

  async function refreshMetas(): Promise<void> {
    const store = await getStore();
    const list = await store.list({ includeDeleted: true });
    metas = new Map(list.map((m) => [m.id, m]));
    recount();
    emit();
  }

  function pieceUpdated(u: PieceUpdate): void {
    try {
      hooks.onPieceUpdated?.(u);
    } catch (e) {
      console.error('[sync] onPieceUpdated', e);
    }
    for (const fn of updateListeners) {
      try {
        fn(u);
      } catch (e) {
        console.error('[sync] onPieceUpdated', e);
      }
    }
  }

  async function flushEditor(id: string): Promise<void> {
    try {
      await hooks.flush?.(id);
    } catch {
      // controller tự báo lỗi lưu
    }
  }

  function statusOf(id: string): PieceSyncStatus {
    if (!signedIn()) return 'local';
    const m = metas.get(id);
    if (errors.has(id)) return 'error';
    if (m?.dirty && (m.deletedAt == null || m.rev)) return netOffline || !online() ? 'offline' : 'pending';
    if (conflicts[id]) return 'conflict';
    if (!m) return 'pending';
    return m.rev ? 'synced' : m.deletedAt != null ? 'synced' : 'pending';
  }

  function markConflict(id: string, copyId: string, at: number): void {
    conflicts = { ...conflicts, [id]: { copyId, at } };
    saveConflicts(conflicts);
  }

  function clearConflict(id: string): void {
    if (!conflicts[id]) return;
    const { [id]: _drop, ...rest } = conflicts;
    void _drop;
    conflicts = rest;
    saveConflicts(conflicts);
  }

  /** Ghi bản máy chủ xuống máy (không dirty) + bản chung = bản đó. */
  async function storeRemote(store: ComposeStore, doc: { data: Composition; rev: number; deleted: boolean }, reason: PieceUpdateReason): Promise<boolean> {
    const c = normalizeComposition(doc.data);
    await flushEditor(c.id);
    const before = await store.getMeta(c.id);
    if (before?.dirty) return false; // vừa sửa trên máy trong lúc tải → để lượt đẩy gộp
    await store.put(c, { dirty: false });
    await store.setSyncInfo(c.id, { rev: doc.rev, dirty: false, syncState: 'synced', baseJson: JSON.stringify(c) });
    const meta = await store.getMeta(c.id);
    if (doc.deleted && meta && meta.deletedAt == null) {
      await store.softDelete(c.id);
      await store.setSyncInfo(c.id, { dirty: false });
    } else if (!doc.deleted && meta && meta.deletedAt != null) {
      await store.restore(c.id);
      await store.setSyncInfo(c.id, { dirty: false });
      if (reason === 'pull') reason = 'restored';
    }
    errors.delete(c.id);
    pieceUpdated({ id: c.id, reason: doc.deleted ? 'deleted' : reason, composition: doc.deleted ? null : c });
    return true;
  }

  // ── Kéo ──

  async function pull(store: ComposeStore): Promise<void> {
    const remote = await api.listPieces();
    const locals = new Map((await store.list({ includeDeleted: true })).map((m) => [m.id, m]));
    const remoteIds = new Set<string>();

    for (const r of remote) {
      remoteIds.add(r.id);
      const l = locals.get(r.id);
      try {
        if (!l) {
          if (r.deleted) continue; // bài đã xoá trên máy chủ, máy này chưa từng có → bỏ qua
          const doc = await api.getPiece(r.id);
          await storeRemote(store, doc, 'new');
          continue;
        }
        if (l.dirty) continue; // lượt đẩy lo (409 → gộp)
        const lrev = l.rev ?? 0;
        if (r.rev > lrev) {
          const doc = await api.getPiece(r.id);
          await storeRemote(store, doc, 'pull');
        } else if (r.rev === lrev) {
          if (r.deleted && l.deletedAt == null) {
            await flushEditor(r.id);
            const again = await store.getMeta(r.id);
            if (again && !again.dirty) {
              await store.softDelete(r.id);
              await store.setSyncInfo(r.id, { dirty: false, syncState: 'synced' });
              pieceUpdated({ id: r.id, reason: 'deleted', composition: null });
            }
          } else if (!r.deleted && l.deletedAt != null) {
            // Khôi phục ở nơi khác mà rev không đổi (hiếm) → khôi phục trên máy.
            await store.restore(r.id);
            await store.setSyncInfo(r.id, { dirty: false });
            pieceUpdated({ id: r.id, reason: 'restored', composition: await store.get(r.id) });
          }
        }
      } catch (e) {
        if (e instanceof ApiError && (e.offline || e.unauthorized)) throw e;
        errors.set(r.id, errMessage(e));
      }
    }

    // Bài có rev nhưng máy chủ không còn (đã xoá hẳn sau 30 ngày, hoặc chủ bài bỏ lời mời) → thành bài riêng trên máy.
    for (const l of locals.values()) {
      if (!l.rev || remoteIds.has(l.id)) continue;
      if (l.deletedAt != null) {
        await store.setSyncInfo(l.id, { rev: 0, dirty: false, syncState: 'local', baseJson: null });
      } else {
        await store.setSyncInfo(l.id, { rev: 0, dirty: true, syncState: 'pending', baseJson: null });
      }
    }
  }

  // ── Đẩy ──

  async function pushAll(store: ComposeStore): Promise<void> {
    // Gộp có xung đột tạo thêm "Bản xung đột" (dirty) → quét lại để đẩy luôn trong lượt này.
    const tried = new Set<string>();
    for (let pass = 0; pass < 3; pass++) {
      const list = (await store.list({ includeDeleted: true })).filter((m) => m.dirty && !tried.has(m.id));
      if (!list.length) return;
      for (const m of list) {
        if (!signedIn()) return;
        tried.add(m.id);
        try {
          await pushOne(store, m.id);
          errors.delete(m.id);
        } catch (e) {
          if (e instanceof ApiError && (e.offline || e.unauthorized)) throw e;
          errors.set(m.id, errMessage(e));
        }
      }
    }
  }

  /** Đẩy một bài; trả rev trên máy chủ (0 nếu bài chỉ ở máy và đã xoá). */
  async function pushOne(store: ComposeStore, id: string, reassigned = false): Promise<number> {
    await flushEditor(id);
    let meta = await store.getMeta(id);
    if (!meta) throw new Error(t('Không tìm thấy bài trên máy'));

    if (meta.deletedAt != null) {
      if (!meta.dirty) return meta.rev ?? 0;
      if (!meta.rev) {
        await store.setSyncInfo(id, { dirty: false });
        return 0;
      }
      try {
        await api.deletePiece(id);
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        if (e.status === 403) {
          // Người được mời xoá bài → rời bài (bỏ mình khỏi danh sách sửa chung), bài của chủ vẫn còn.
          const email = session.get().user?.email;
          if (email) await api.removeCollaborator(id, email);
          await store.setSyncInfo(id, { dirty: false, rev: 0, syncState: 'local', baseJson: null });
          return 0;
        }
        if (e.status !== 404) throw e;
      }
      await store.setSyncInfo(id, { dirty: false, syncState: 'synced' });
      return meta.rev;
    }

    if (!meta.dirty && meta.rev) return meta.rev;

    for (let round = 0; round < MAX_MERGE_ROUNDS; round++) {
      const local = await store.get(id);
      if (!local) throw new Error(t('Không tìm thấy bài trên máy'));
      // Bộ đếm lần ghi lúc đọc bài: khác đi sau khi đẩy xong = máy vừa sửa trong lúc đẩy → còn dirty.
      const seq = (await store.getMeta(id))?.localSeq;
      const baseRev = meta.rev ?? 0;
      let res: PutResult<Composition>;
      try {
        res = await api.putPiece(id, baseRev, local);
      } catch (e) {
        if (!reassigned && e instanceof ApiError && e.status === 403 && OTHER_OWNER_RE.test(e.message) && (await belongsToOther(id))) {
          // Cùng id với bài của người khác (mất quyền sửa chung, đổi tài khoản, id trùng) → đổi id bài trên máy rồi đẩy
          // như bài mới. (Máy chủ chưa có mã lỗi riêng nên nhận ra bằng câu thông báo "…thuộc về người khác".)
          return pushOne(store, await reassignId(store, local), true);
        }
        throw e;
      }
      if (res.ok) {
        const now = await store.getMeta(id);
        const same = !!now && now.modified === local.modified && now.localSeq === seq;
        await store.setSyncInfo(id, {
          rev: res.rev,
          baseJson: JSON.stringify(local),
          dirty: same ? false : true,
          syncState: same ? 'synced' : 'pending',
        });
        const mark = conflicts[id];
        if (mark && local.modified > mark.at) clearConflict(id);
        return res.rev;
      }

      // 409: gộp 3 chiều.
      const cf = res.conflict;
      if (!cf.data) {
        // Máy chủ không còn bài (xoá hẳn) mà máy có rev cũ → tạo lại như bài mới.
        await store.setSyncInfo(id, { rev: 0, baseJson: null });
        meta = { ...meta, rev: 0 };
        continue;
      }
      const remote = normalizeComposition(cf.data);
      const base = parseComp(await store.getBase(id)) ?? emptyBaseFor(local, remote);
      const { merged: rawMerged, conflict } = await merge(base, local, remote);
      const merged = normalizeComposition({ ...rawMerged, id });

      // Bản trên máy đổi trong lúc gộp → làm lại vòng sau với bản mới nhất.
      await flushEditor(id);
      const latest = await store.getMeta(id);
      if (latest && latest.modified !== local.modified) {
        meta = latest;
        continue;
      }

      let copyId: string | undefined;
      if (conflict) {
        // Phía thắng = phía có `modified` lớn hơn (bằng nhau: máy) → giữ phía thua thành bài riêng.
        const loser = local.modified >= remote.modified ? remote : local;
        const copy = conflictCopy(loser);
        await store.put(copy, { dirty: true });
        copyId = copy.id;
        markConflict(id, copy.id, merged.modified);
      }
      await store.put(merged, { dirty: true, backup: true });
      await store.setSyncInfo(id, { rev: cf.rev, baseJson: JSON.stringify(remote), syncState: conflict ? 'conflict' : 'pending' });
      pieceUpdated({ id, reason: 'merge', composition: merged, ...(copyId ? { conflictCopyId: copyId } : {}) });
      meta = (await store.getMeta(id)) ?? meta;
    }
    throw new Error(t('Bài đổi liên tục trong lúc đồng bộ, sẽ thử lại sau'));
  }

  async function belongsToOther(id: string): Promise<boolean> {
    try {
      await api.getPiece(id);
      return false;
    } catch (e) {
      return e instanceof ApiError && (e.status === 404 || e.status === 403);
    }
  }

  /**
   * Đổi id bài trên máy (id cũ đã thuộc về người khác): bản sao mang id mới, bài cũ vào thùng rác.
   * Dùng bản MỚI NHẤT trong kho (người dùng có thể vừa gõ thêm trong lúc chờ hai vòng mạng của pushOne), và KHÔNG
   * purge id cũ — purge xoá luôn mọi bản khôi phục, nên chỉ xoá mềm để còn lấy lại được từ thùng rác 30 ngày.
   */
  async function reassignId(store: ComposeStore, c: Composition): Promise<string> {
    await flushEditor(c.id);
    const latest = (await store.get(c.id)) ?? c;
    const copy: Composition = { ...latest, id: compositionId() };
    await store.put(copy, { dirty: true });
    await store.softDelete(c.id);
    // Bài cũ chỉ còn ở máy này (id trên máy chủ là của người khác) → không đẩy, không xoá trên máy chủ.
    await store.setSyncInfo(c.id, { rev: 0, dirty: false, syncState: 'local', baseJson: null });
    pieceUpdated({ id: c.id, reason: 'deleted', composition: null });
    pieceUpdated({ id: copy.id, reason: 'new', composition: copy });
    return copy.id;
  }

  // ── Một lượt ──

  async function round(doPull: boolean): Promise<void> {
    if (!signedIn() || disposed) {
      setState({ status: 'signedOut', error: null });
      return;
    }
    if (!online()) {
      netOffline = true;
      await refreshMetas().catch(() => {});
      setState({ status: 'offline', error: t('Đang ngoại tuyến — bài vẫn lưu trên máy và sẽ đồng bộ khi có mạng.') });
      return;
    }
    setState({ status: 'syncing' });
    try {
      const store = await getStore();
      await checkUser();
      await withLock(async () => {
        if (doPull) await pull(store);
        await pushAll(store);
      });
      netOffline = false;
      await refreshMetas();
      const firstErr = errors.size ? [...errors.values()][0] : null;
      setState({ status: firstErr ? 'error' : 'idle', error: firstErr, ...(doPull ? { lastSync: Date.now() } : {}) });
    } catch (e) {
      await refreshMetas().catch(() => {});
      if (e instanceof ApiError && e.unauthorized) {
        setState({ status: 'signedOut', error: null });
      } else if (e instanceof ApiError && e.offline) {
        netOffline = true;
        recount();
        setState({ status: 'offline', error: e.status === 0 ? t('Không kết nối được máy chủ PiEm — bài vẫn lưu trên máy.') : e.message });
      } else {
        setState({ status: 'error', error: errMessage(e) });
      }
    }
  }

  /** Xếp hàng một lượt; đang chạy thì chạy lại một lần sau khi xong. */
  function schedule(doPull: boolean): Promise<void> {
    if (running) {
      rerun = { pull: (rerun?.pull ?? false) || doPull };
      return running;
    }
    running = (async () => {
      try {
        await round(doPull);
        while (rerun && !disposed) {
          const next = rerun;
          rerun = null;
          await round(next.pull);
        }
      } finally {
        running = null;
      }
    })();
    return running;
  }

  // ── Sự kiện ──

  const onVisible = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') void schedule(true);
  };
  const onOnline = () => {
    netOffline = false;
    void schedule(true);
  };
  const onOffline = () => {
    netOffline = true;
    if (signedIn()) setState({ status: 'offline', error: t('Đang ngoại tuyến — bài vẫn lưu trên máy và sẽ đồng bộ khi có mạng.') });
  };

  function startTimers(): void {
    if (deps.manual || pullTimer) return;
    pullTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void schedule(true);
    }, pullInterval);
  }

  function stopTimers(): void {
    if (pullTimer) clearInterval(pullTimer);
    pullTimer = null;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = null;
  }

  /** Đăng nhập tài khoản khác với lần đồng bộ trước → bài đã đồng bộ với tài khoản cũ thành bài riêng trên máy
   *  (rồi được đẩy lên tài khoản mới như bài mới). Trả true nếu đã tách. */
  async function checkUser(): Promise<void> {
    const uid = session.get().user?.id;
    if (!uid) return;
    const last = loadLastUser();
    if (last && last !== uid) await detachAll();
    if (last !== uid) saveLastUser(uid);
  }

  const unsubSession = session.onChange((s) => {
    if (s.status === 'signedIn') {
      if (state.status === 'signedOut') void schedule(true);
      startTimers();
    } else if (s.status === 'signedOut') {
      stopTimers();
      errors.clear();
      setState({ status: 'signedOut', error: null });
    }
  });

  async function detachAll(): Promise<void> {
    const store = await getStore();
    for (const m of await store.list({ includeDeleted: true })) {
      if (m.rev) await store.setSyncInfo(m.id, { rev: 0, baseJson: null, dirty: m.deletedAt == null, syncState: 'local' });
    }
    conflicts = {};
    saveConflicts(conflicts);
  }

  if (!deps.manual && typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
  }
  if (signedIn()) {
    startTimers();
    if (!deps.manual) void schedule(true);
  }

  return {
    get state() {
      return state;
    },
    statusOf,
    errorOf: (id) => errors.get(id) ?? null,
    statuses() {
      const out = new Map<string, PieceSyncStatus>();
      for (const id of metas.keys()) out.set(id, statusOf(id));
      return out;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onPieceUpdated(fn) {
      updateListeners.add(fn);
      return () => updateListeners.delete(fn);
    },
    setEditorHooks(h) {
      hooks = h;
      return () => {
        if (hooks === h) hooks = {};
      };
    },
    notifyLocalChange(id) {
      if (id) errors.delete(id);
      void refreshMetas().catch(() => {});
      if (!signedIn() || disposed) return;
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = setTimeout(() => {
        pushTimer = null;
        void schedule(false);
      }, pushDelay);
    },
    syncNow: () => schedule(true),
    async ensureUploaded(id) {
      if (!signedIn()) throw new ApiError(401, t('Cần đăng nhập để chia sẻ bài.'));
      if (!online()) throw new ApiError(0, t('Không kết nối được máy chủ PiEm.'));
      // Chờ lượt đang chạy rồi đẩy riêng bài này (trong khoá giữa các tab).
      if (running) await running.catch(() => {});
      const store = await getStore();
      await checkUser();
      try {
        const rev = await withLock(() => pushOne(store, id));
        errors.delete(id);
        return rev;
      } finally {
        await refreshMetas().catch(() => {});
      }
    },
    acknowledgeConflict(id) {
      clearConflict(id);
      recount();
      emit();
    },
    dispose() {
      disposed = true;
      stopTimers();
      unsubSession();
      if (!deps.manual && typeof window !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
      listeners.clear();
      updateListeners.clear();
    },
  };
}

// ───────────────────────── Một bản cho cả app ─────────────────────────

let shared: ComposeSync | null = null;
const sharedListeners = new Set<() => void>();

/** Bật lớp đồng bộ dùng chung (idempotent). AccountPanel gọi khi gắn; App / ComposeController có thể gọi sớm hơn. */
export function startComposeSync(deps?: SyncDeps): ComposeSync {
  if (!shared) {
    shared = createSync(deps);
    for (const fn of sharedListeners) fn();
  }
  return shared;
}

/** Lớp đồng bộ dùng chung nếu đã bật, null nếu chưa. */
export function getComposeSync(): ComposeSync | null {
  return shared;
}

const NOOP_STATE: SyncState = { status: 'signedOut', lastSync: null, pending: 0, conflicts: 0, error: null };

/** Hook React: trạng thái tổng của lớp đồng bộ (mặc định bản dùng chung). */
export function useSyncState(sync: ComposeSync | null = shared): SyncState {
  return useSyncExternalStore(
    (cb) => {
      const unsub = sync?.onChange(cb);
      sharedListeners.add(cb);
      return () => {
        unsub?.();
        sharedListeners.delete(cb);
      };
    },
    () => sync?.state ?? shared?.state ?? NOOP_STATE,
  );
}

/** Hook React: trạng thái đồng bộ một bài (null id → 'local'). */
export function usePieceSyncStatus(id: string | null, sync: ComposeSync | null = shared): PieceSyncStatus {
  useSyncState(sync);
  const s = sync ?? shared;
  return id && s ? s.statusOf(id) : 'local';
}

/** Nhãn ngắn (đã dịch) cho trạng thái một bài — dùng trong danh sách "Bài của tôi". */
export function pieceSyncLabel(s: PieceSyncStatus): string {
  switch (s) {
    case 'local':
      return t('Chỉ trên máy');
    case 'synced':
      return t('Đã đồng bộ');
    case 'pending':
      return t('Chờ đồng bộ');
    case 'offline':
      return t('Ngoại tuyến');
    case 'error':
      return t('Lỗi đồng bộ');
    case 'conflict':
      return t('Có bản xung đột');
  }
}

/** Câu (đã dịch) cho trạng thái tổng. */
export function syncStateLabel(s: SyncState): string {
  switch (s.status) {
    case 'signedOut':
      return t('Chưa đăng nhập — bài chỉ lưu trên máy này.');
    case 'syncing':
      return t('Đang đồng bộ…');
    case 'offline':
      return s.error ?? t('Đang ngoại tuyến — bài vẫn lưu trên máy và sẽ đồng bộ khi có mạng.');
    case 'error':
      return t('Lỗi đồng bộ: {e}', { e: s.error ?? '' });
    case 'idle':
      return s.pending ? t('{n} bài chờ đồng bộ', { n: s.pending }) : t('Đã đồng bộ');
  }
}
