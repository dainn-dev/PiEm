// Hoàn tác / làm lại không giới hạn trong phiên. Lưu lệnh (diff), không chụp cả bài.
// Kéo liên tục (dời nốt, đổi độ dài, vẽ cường độ…) đẩy nhiều lệnh cùng `coalesceKey` → gộp thành một bước;
// gọi endCoalesce() khi thả chuột (hoặc đổi khoá) để bước sau thành bước mới.

import type { MsgKey } from '../i18n';
import { mergeCommands, type Command } from './commands';
import type { Composition } from './types';

export type HistoryEventKind = 'push' | 'undo' | 'redo' | 'reset' | 'replace';

export interface HistoryEvent {
  kind: HistoryEventKind;
  /** Lệnh vừa áp (push: lệnh đã gộp nếu có coalesce; undo: lệnh bị hoàn tác; redo: lệnh làm lại). */
  command?: Command;
}

export type HistoryListener = (state: Composition, e: HistoryEvent) => void;

export class History {
  private _state: Composition;
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  private coalesceKey: string | null = null;
  private readonly listeners = new Set<HistoryListener>();

  constructor(initial: Composition) {
    this._state = initial;
  }

  get state(): Composition {
    return this._state;
  }
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
  /** Nhãn bước sẽ hoàn tác / làm lại (khoá dịch) — cho tooltip "Hoàn tác: Dời nốt". */
  get undoLabel(): MsgKey | null {
    return this.undoStack[this.undoStack.length - 1]?.label ?? null;
  }
  get redoLabel(): MsgKey | null {
    return this.redoStack[this.redoStack.length - 1]?.label ?? null;
  }
  get undoDepth(): number {
    return this.undoStack.length;
  }

  /**
   * Áp lệnh và ghi vào ngăn hoàn tác. `coalesceKey` trùng khoá của bước trước (chưa endCoalesce) → gộp vào bước đó.
   * null → không làm gì. Trả về bài mới.
   */
  push(cmd: Command | null, opts: { coalesceKey?: string } = {}): Composition {
    if (!cmd) return this._state;
    this._state = cmd.apply(this._state);
    this.redoStack.length = 0;
    const key = opts.coalesceKey ?? null;
    const top = this.undoStack[this.undoStack.length - 1];
    let recorded = cmd;
    if (key !== null && key === this.coalesceKey && top) {
      recorded = mergeCommands(top, cmd);
      this.undoStack[this.undoStack.length - 1] = recorded;
    } else this.undoStack.push(cmd);
    this.coalesceKey = key;
    this.emit({ kind: 'push', command: recorded });
    return this._state;
  }

  /** Kết thúc chuỗi gộp (thả chuột / kết thúc cử chỉ). */
  endCoalesce(): void {
    this.coalesceKey = null;
  }

  undo(): Composition | null {
    const cmd = this.undoStack.pop();
    if (!cmd) return null;
    this.coalesceKey = null;
    this._state = cmd.invert(this._state).apply(this._state);
    this.redoStack.push(cmd);
    this.emit({ kind: 'undo', command: cmd });
    return this._state;
  }

  redo(): Composition | null {
    const cmd = this.redoStack.pop();
    if (!cmd) return null;
    this.coalesceKey = null;
    this._state = cmd.apply(this._state);
    this.undoStack.push(cmd);
    this.emit({ kind: 'redo', command: cmd });
    return this._state;
  }

  /** Mở bài khác: đặt trạng thái mới, xoá cả hai ngăn. */
  reset(c: Composition): void {
    this._state = c;
    this.undoStack = [];
    this.redoStack = [];
    this.coalesceKey = null;
    this.emit({ kind: 'reset' });
  }

  /**
   * Thay trạng thái từ ngoài (vd. đồng bộ kéo bản gộp về) mà không ghi bước hoàn tác. Các bước cũ có thể không còn
   * khớp nên xoá hết (an toàn hơn hoàn tác sai).
   */
  replace(c: Composition): void {
    this._state = c;
    this.undoStack = [];
    this.redoStack = [];
    this.coalesceKey = null;
    this.emit({ kind: 'replace' });
  }

  onChange(cb: HistoryListener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(e: HistoryEvent): void {
    for (const cb of [...this.listeners]) cb(this._state, e);
  }
}
