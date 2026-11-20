// Lớp bọc `PracticeMatcher` (WASM, logic trong crates/piano-core/src/practice.rs) theo interface Matcher.
// Tạo qua createMatcher() trong ./index.ts. Ngữ nghĩa chi tiết: xem đầu file practice.rs.

import type { PracticeMatcher } from '../wasm/piano_core';
import type { Matcher, NoteGroup, NoteResult, PracticeOptions, PracticeStats } from './practice';

export class WasmMatcher implements Matcher {
  #inner: PracticeMatcher | null;

  constructor(inner: PracticeMatcher) {
    this.#inner = inner;
  }

  #get(): PracticeMatcher {
    if (!this.#inner) throw new Error('Matcher đã bị dispose');
    return this.#inner;
  }

  reset(time: number, clearStats = false): void {
    this.#get().reset(time, clearStats);
  }

  setOptions(opts: Partial<PracticeOptions>): void {
    this.#get().setOptions(opts);
  }

  noteOn(midi: number, time: number): NoteResult {
    return this.#get().noteOn(midi, time) as NoteResult;
  }

  advance(time: number): NoteResult[] {
    return this.#get().advance(time) as NoteResult[];
  }

  currentGroup(time: number): NoteGroup | null {
    return this.#get().currentGroup(time) as NoteGroup | null;
  }

  get stats(): PracticeStats {
    return this.#get().stats() as PracticeStats;
  }

  dispose(): void {
    this.#inner?.free();
    this.#inner = null;
  }
}
