// Đồng bộ tiến độ học (localStorage 'piem.learn' của Trainer) qua /api/progress của máy chủ PiEm.
//
// Tài liệu trên máy chủ: { v: 1, learn: <Store của Trainer> } (bọc lại để sau này thêm khoá khác). Ghi theo rev:
// PUT { baseRev } → 409 trả bản máy chủ → gộp rồi ghi lại.
//
// Gộp hai phía an toàn (không bao giờ làm mất thành tích), không cần bản chung:
//   best[id]       lấy độ chính xác cao hơn; bằng nhau lấy thời gian trả lời (avgMs) nhỏ hơn — giống Trainer
//   bestScore[id]  lấy điểm cao hơn                   played[id]  lấy lần chơi muộn hơn
//   days[ngày]     ms = lớn hơn, session = một trong hai đã xong (giữ chuỗi ngày)
//   notes[nhóm][phím]  lấy thống kê có nhiều lượt hơn (n) — bộ đếm cộng dồn nên không cộng hai phía (sẽ đếm trùng)
//   session (kế hoạch buổi tập)  ngày muộn hơn; cùng ngày thì buổi đi xa hơn (extra, rồi index)
//   history[id]    hợp các lượt hai phía (bỏ trùng theo thời điểm), giữ lượt đầu + 29 lượt mới nhất
//   lessons[id]    lấy lần hoàn thành sớm hơn
//   labels / last / mode  tuỳ chọn của máy này (giữ bản máy; máy chưa có thì lấy máy chủ)
// Xoá tiến độ (Cài đặt → Tiến độ học → Xoá) trên một máy: máy nhận ra bản máy rỗng trong khi bản đã đồng bộ lần trước
// có dữ liệu → ghi đè máy chủ bằng bản rỗng thay vì gộp (nếu không, tiến độ cũ sẽ quay lại).
//
// Trainer giữ tiến độ trong bộ nhớ, nên đọc / ghi qua trainer.exportProgress() / importProgress() (không ghi thẳng
// localStorage). Chỉ áp bản gộp khi Trainer đang rảnh (importProgress dừng lượt đang chạy) — đang tập thì để lượt sau.

import { getSession, onSessionChange } from '../account/session';
import * as accountApi from '../account/api';
import { ApiError } from '../account/api';
import type { ProgressDoc, PutResult } from '../account/types';
import { t } from '../i18n';

/** Phần Trainer mà lớp đồng bộ cần (Trainer thật thoả kiểu này). */
export interface ProgressHost {
  exportProgress(): string;
  importProgress(text: string): boolean;
  /** true = đang chạy một lượt (không áp bản gộp lúc này). */
  readonly active: boolean;
  onChange(cb: () => void): () => void;
}

/** Dữ liệu tiến độ (khớp Store trong Trainer.ts; giữ nguyên trường lạ). */
export interface LearnData {
  notes?: Record<string, Record<string, { n: number; ok: number; ms: number }>>;
  best?: Record<string, { accuracy: number; avgMs: number }>;
  bestScore?: Record<string, number>;
  labels?: boolean;
  last?: string;
  mode?: string;
  played?: Record<string, number>;
  days?: Record<string, { ms: number; session?: boolean }>;
  session?: { date: string; blocks: unknown[]; index: number; extra: number };
  history?: Record<string, { t: number; a: number }[]>;
  lessons?: Record<string, number>;
  [k: string]: unknown;
}

/** Tài liệu tiến độ lưu trên máy chủ. */
export interface ProgressPayload {
  v: 1;
  learn: LearnData;
}

export type ProgressSyncStatus = 'disabled' | 'signedOut' | 'idle' | 'syncing' | 'offline' | 'error';

export interface ProgressSyncState {
  enabled: boolean;
  status: ProgressSyncStatus;
  lastSync: number | null;
  error: string | null;
}

export interface ProgressSync {
  readonly state: ProgressSyncState;
  onChange(fn: (s: ProgressSyncState) => void): () => void;
  /** Bật / tắt (lưu ở máy này, mặc định bật). */
  setEnabled(on: boolean): void;
  /** Đồng bộ ngay. Không ném; kết quả ở `state`. */
  syncNow(): Promise<void>;
  dispose(): void;
}

export interface ProgressApi {
  getProgress(): Promise<ProgressDoc<ProgressPayload>>;
  putProgress(baseRev: number, data: ProgressPayload): Promise<PutResult<ProgressPayload>>;
}

export interface ProgressSyncDeps {
  api?: ProgressApi;
  /** Gộp các lần đổi tiến độ (ms) trước khi đẩy, mặc định 10 000. */
  pushDelay?: number;
  /** Kéo định kỳ (ms), mặc định 120 000. */
  pullInterval?: number;
  manual?: boolean;
}

const META_KEY = 'piem.learn.sync';

interface SyncMeta {
  enabled: boolean;
  /** Tài khoản của lần đồng bộ trước (đổi tài khoản → bỏ rev / base). */
  user?: string;
  rev?: number;
  /** JSON bản đã đồng bộ lần trước (nhận ra "xoá tiến độ"). */
  base?: string;
}

function loadMeta(): SyncMeta {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (raw) {
      const o = JSON.parse(raw) as Partial<SyncMeta>;
      return { ...o, enabled: o.enabled !== false };
    }
  } catch {
    // hỏng → mặc định
  }
  return { enabled: true };
}

function saveMeta(m: SyncMeta): void {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(m));
  } catch {
    // bỏ qua
  }
}

/** Đồng bộ tiến độ học đang bật ở máy này không (đọc được khi chưa tạo ProgressSync). */
export function progressSyncEnabled(): boolean {
  return loadMeta().enabled;
}

// ───────────────────────── Gộp ─────────────────────────

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function mergeRecord<T>(a: Record<string, T> | undefined, b: Record<string, T> | undefined, pick: (x: T, y: T) => T): Record<string, T> | undefined {
  if (!a && !b) return undefined;
  const out: Record<string, T> = { ...(b ?? {}) };
  for (const [k, v] of Object.entries(a ?? {})) out[k] = k in out ? pick(v, out[k]) : v;
  return out;
}

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);

/** Gộp tiến độ máy (`local`) với máy chủ (`remote`) theo các quy tắc ở đầu tệp. Thuần, không đổi đầu vào. */
export function mergeLearn(local: LearnData, remote: LearnData): LearnData {
  const out: LearnData = { ...remote, ...local };

  const best = mergeRecord(local.best, remote.best, (x, y) => {
    const ax = num(x?.accuracy);
    const ay = num(y?.accuracy);
    if (ax !== ay) return ax > ay ? x : y;
    return num(y?.avgMs) < num(x?.avgMs) ? y : x;
  });
  if (best) out.best = best;

  const bestScore = mergeRecord(local.bestScore, remote.bestScore, (x, y) => Math.max(num(x), num(y)));
  if (bestScore) out.bestScore = bestScore;

  const played = mergeRecord(local.played, remote.played, (x, y) => Math.max(num(x), num(y)));
  if (played) out.played = played;

  const days = mergeRecord(local.days, remote.days, (x, y) => {
    const d: { ms: number; session?: boolean } = { ms: Math.max(num(x?.ms), num(y?.ms)) };
    if (x?.session || y?.session) d.session = true;
    return d;
  });
  if (days) out.days = days;

  const notes = mergeRecord(local.notes, remote.notes, (x, y) =>
    mergeRecord(isObj(x) ? x : {}, isObj(y) ? y : {}, (s, r) => (num(r?.n) > num(s?.n) ? r : s)) ?? {},
  );
  if (notes) out.notes = notes;

  const history = mergeRecord(local.history, remote.history, (x, y) => {
    const byT = new Map<number, { t: number; a: number }>();
    for (const e of [...(Array.isArray(y) ? y : []), ...(Array.isArray(x) ? x : [])]) if (isObj(e)) byT.set(num(e.t), { t: num(e.t), a: num(e.a) });
    const list = [...byT.values()].sort((a, b) => a.t - b.t);
    return list.length > 30 ? [list[0], ...list.slice(list.length - 29)] : list;
  });
  if (history) out.history = history;

  const lessons = mergeRecord(local.lessons, remote.lessons, (x, y) => {
    const a = num(x);
    const b = num(y);
    return a && b ? Math.min(a, b) : a || b;
  });
  if (lessons) out.lessons = lessons;

  const ls = isObj(local.session) ? local.session : undefined;
  const rs = isObj(remote.session) ? remote.session : undefined;
  if (ls && rs) {
    if (rs.date !== ls.date) out.session = String(rs.date) > String(ls.date) ? rs : ls;
    else out.session = num(rs.extra) > num(ls.extra) || (num(rs.extra) === num(ls.extra) && num(rs.index) > num(ls.index)) ? rs : ls;
  } else if (ls || rs) {
    out.session = (ls ?? rs)!;
  }

  // Tuỳ chọn của máy: giữ bản máy (đã có trong `...local`); máy chưa có thì lấy máy chủ (đã có trong `...remote`).
  return out;
}

/** Tiến độ rỗng (chưa có thành tích nào) — sau "Xoá tiến độ" hoặc máy mới. */
export function isEmptyLearn(d: LearnData | null | undefined): boolean {
  if (!d) return true;
  const n = (o: unknown) => (isObj(o) ? Object.keys(o).length : 0);
  return n(d.best) === 0 && n(d.bestScore) === 0 && n(d.days) === 0 && n(d.played) === 0 && n(d.notes) === 0 && n(d.lessons) === 0;
}

/** So sánh hai bản theo nội dung (thứ tự khoá không quan trọng). */
function stableJson(x: unknown): string {
  if (Array.isArray(x)) return '[' + x.map(stableJson).join(',') + ']';
  if (isObj(x)) {
    return (
      '{' +
      Object.keys(x)
        .filter((k) => x[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + stableJson(x[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(x) ?? 'null';
}

function readLocal(host: ProgressHost): LearnData {
  try {
    const o = JSON.parse(host.exportProgress()) as { data?: unknown };
    return isObj(o.data) ? (o.data as LearnData) : {};
  } catch {
    return {};
  }
}

function writeLocal(host: ProgressHost, data: LearnData): boolean {
  return host.importProgress(JSON.stringify({ app: 'piem', kind: 'learn-progress', version: 1, data: { notes: {}, best: {}, bestScore: {}, ...data } }));
}

function asPayload(x: unknown): LearnData | null {
  if (!isObj(x)) return null;
  if (isObj(x.learn)) return x.learn as LearnData;
  return null;
}

// ───────────────────────── Lớp đồng bộ ─────────────────────────

const defaultApi: ProgressApi = {
  getProgress: () => accountApi.getProgress<ProgressPayload>(),
  putProgress: (rev, data) => accountApi.putProgress(rev, data),
};

export function createProgressSync(host: ProgressHost, deps: ProgressSyncDeps = {}): ProgressSync {
  const api = deps.api ?? defaultApi;
  const pushDelay = deps.pushDelay ?? 10_000;
  const pullInterval = deps.pullInterval ?? 120_000;
  let meta = loadMeta();
  const signedIn = () => getSession().status === 'signedIn';
  let state: ProgressSyncState = {
    enabled: meta.enabled,
    status: !meta.enabled ? 'disabled' : signedIn() ? 'idle' : 'signedOut',
    lastSync: null,
    error: null,
  };
  const listeners = new Set<(s: ProgressSyncState) => void>();
  let running: Promise<void> | null = null;
  let again = false;
  let pushTimer: ReturnType<typeof setTimeout> | null = null;
  let pullTimer: ReturnType<typeof setInterval> | null = null;
  let applying = false;
  let deferred = false;
  let disposed = false;

  function setState(p: Partial<ProgressSyncState>): void {
    state = { ...state, ...p };
    for (const fn of listeners) fn(state);
  }

  async function round(): Promise<void> {
    if (disposed) return;
    if (!meta.enabled) return setState({ status: 'disabled', error: null });
    if (!signedIn()) return setState({ status: 'signedOut', error: null });
    const uid = getSession().user?.id;
    if (uid && meta.user !== uid) {
      meta = { enabled: meta.enabled, user: uid };
      saveMeta(meta);
    }
    setState({ status: 'syncing' });
    try {
      let local = readLocal(host);
      const reset = isEmptyLearn(local) && !!meta.base && !isEmptyLearn(JSON.parse(meta.base) as LearnData);
      let doc = await api.getProgress();
      for (let i = 0; i < 4; i++) {
        const remote = asPayload(doc.data);
        const merged = reset || !remote ? local : mergeLearn(local, remote);
        const mergedJson = stableJson(merged);
        if (mergedJson !== stableJson(local)) {
          if (host.active) {
            // Đang tập: không thay tiến độ giữa lượt — để lần sau (lượt kết thúc sẽ gọi onChange).
            deferred = true;
            setState({ status: 'idle', error: null });
            return;
          }
          applying = true;
          try {
            writeLocal(host, merged);
          } finally {
            applying = false;
          }
          local = readLocal(host);
        }
        if (remote && stableJson(remote) === mergedJson) {
          meta = { ...meta, rev: doc.rev, base: JSON.stringify(merged) };
          saveMeta(meta);
          break;
        }
        const res = await api.putProgress(doc.rev, { v: 1, learn: merged });
        if (res.ok) {
          meta = { ...meta, rev: res.rev, base: JSON.stringify(merged) };
          saveMeta(meta);
          break;
        }
        doc = { rev: res.conflict.rev, modified: Date.now(), data: res.conflict.data };
        if (i === 3) throw new Error(t('Tiến độ đổi liên tục trên máy chủ, sẽ thử lại sau'));
      }
      deferred = false;
      setState({ status: 'idle', lastSync: Date.now(), error: null });
    } catch (e) {
      if (e instanceof ApiError && e.unauthorized) setState({ status: 'signedOut', error: null });
      else if (e instanceof ApiError && e.offline) setState({ status: 'offline', error: e.message });
      else setState({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  }

  function syncNow(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await round();
        } while (again && !disposed);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  function schedulePush(): void {
    if (applying || disposed || !meta.enabled || !signedIn()) return;
    if (pushTimer) clearTimeout(pushTimer);
    // Có bản gộp đang chờ (lúc đang tập) → áp ngay khi Trainer rảnh.
    const delay = deferred && !host.active ? 500 : pushDelay;
    pushTimer = setTimeout(() => {
      pushTimer = null;
      void syncNow();
    }, delay);
  }

  const unsubHost = host.onChange(schedulePush);
  const unsubSession = onSessionChange((s) => {
    if (s.status === 'signedIn') void syncNow();
    else if (s.status === 'signedOut') setState({ status: meta.enabled ? 'signedOut' : 'disabled', error: null });
  });
  const onVisible = () => {
    if (document.visibilityState === 'visible') void syncNow();
  };
  if (!deps.manual && typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    pullTimer = setInterval(() => {
      if (document.visibilityState !== 'hidden' && signedIn() && meta.enabled) void syncNow();
    }, pullInterval);
    if (signedIn() && meta.enabled) void syncNow();
  }

  return {
    get state() {
      return state;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setEnabled(on) {
      meta = { ...meta, enabled: on };
      saveMeta(meta);
      setState({ enabled: on, status: on ? (signedIn() ? 'idle' : 'signedOut') : 'disabled', error: null });
      if (on) void syncNow();
    },
    syncNow,
    dispose() {
      disposed = true;
      unsubHost();
      unsubSession();
      if (pushTimer) clearTimeout(pushTimer);
      if (pullTimer) clearInterval(pullTimer);
      if (!deps.manual && typeof window !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('online', onVisible);
      }
      listeners.clear();
    },
  };
}

// ───────────────────────── Một bản cho cả app ─────────────────────────

let shared: ProgressSync | null = null;

/** Bật đồng bộ tiến độ dùng chung cho `trainer` (idempotent). AccountPanel gọi khi gắn. */
export function startProgressSync(host: ProgressHost, deps?: ProgressSyncDeps): ProgressSync {
  shared ??= createProgressSync(host, deps);
  return shared;
}

export function getProgressSync(): ProgressSync | null {
  return shared;
}
