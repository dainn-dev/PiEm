// Gom mọi nguồn phím của người chơi (chuột, bàn phím máy tính, đàn MIDI, micro) về một đường:
// tiếng (sampler, tuỳ nguồn) → chấm điểm (PracticeController) → màu phím (PlaybackVisualizer).
//
// Đàn điện tự phát tiếng nên mặc định KHÔNG phát lại note MIDI qua sampler (playMidiThrough = false);
// micro là tiếng đàn thật nên không bao giờ phát lại; chuột/bàn phím máy tính luôn kêu qua sampler như trước.

import type { PianoSampler } from '../audio/PianoSampler';
import type { NoteResult } from '../core/practice';
import type { MidiInputEvent } from '../input/types';
import { JUDGE_COLOR, USER_COLOR, type PlaybackVisualizer } from '../scene/PlaybackVisualizer';
import type { PracticeController } from './PracticeController';

export type InputSource = 'pointer' | 'keyboard' | 'midi' | 'mic';

/** Bù độ trễ tối đa (giây) theo nguồn: micro nhận nốt sau ~80–100 ms (phân tích phổ), các nguồn khác gần như tức thì. */
const MAX_DELAY: Record<InputSource, number> = { pointer: 0.1, keyboard: 0.1, midi: 0.1, mic: 0.3 };

/** Màu phím người chơi theo kết quả chấm (null = không chấm → xanh lá như chơi tự do). */
export function judgmentColor(result: NoteResult | null): number {
  if (!result) return USER_COLOR;
  switch (result.judgment) {
    case 'perfect':
    case 'good':
      return JUDGE_COLOR.correct;
    case 'early':
    case 'late':
      return JUDGE_COLOR.timing;
    default:
      return JUDGE_COLOR.wrong;
  }
}

interface Deps {
  sampler: PianoSampler;
  visualizer: PlaybackVisualizer;
  controller: PracticeController;
  /** Gọi khi có phím bấm (hiện tên note trên HUD). */
  onNote?: (midi: number) => void;
}

export class InputRouter {
  /** Phát tiếng note từ đàn MIDI qua sampler của máy (tắt mặc định: đàn tự kêu). */
  playMidiThrough = false;
  /** midi → số nguồn đang giữ (cho minimap). */
  readonly userKeys = new Map<number, number>();

  private readonly deps: Deps;
  /** Phím đang giữ theo nguồn: "nguồn:midi" → có đang kêu qua sampler không. */
  private readonly held = new Map<string, boolean>();
  /** Pedal của đàn MIDI (chỉ ảnh hưởng tiếng phát qua sampler). */
  private pedal = false;
  private readonly sustained = new Set<number>();

  constructor(deps: Deps) {
    this.deps = deps;
  }

  down(midi: number, velocity: number, source: InputSource, eventTime?: number): NoteResult | null {
    const key = `${source}:${midi}`;
    if (this.held.has(key)) this.up(midi, source); // note-on lặp không có note-off
    const { sampler, visualizer, controller } = this.deps;
    const sound = source === 'pointer' || source === 'keyboard' || (source === 'midi' && this.playMidiThrough);
    if (sound) {
      sampler.unlock();
      if (this.sustained.delete(midi)) sampler.noteOff(midi);
      sampler.noteOn(midi, velocity);
    }
    this.held.set(key, sound);
    const result = controller.noteOn(midi, eventTime, MAX_DELAY[source]);
    visualizer.userDown(midi, judgmentColor(result));
    this.userKeys.set(midi, (this.userKeys.get(midi) ?? 0) + 1);
    this.deps.onNote?.(midi);
    return result;
  }

  up(midi: number, source: InputSource): void {
    const key = `${source}:${midi}`;
    const sound = this.held.get(key);
    if (sound === undefined) return;
    this.held.delete(key);
    if (sound) {
      if (source === 'midi' && this.pedal) this.sustained.add(midi);
      else this.deps.sampler.noteOff(midi);
    }
    this.deps.visualizer.userUp(midi);
    const n = (this.userKeys.get(midi) ?? 0) - 1;
    if (n > 0) this.userKeys.set(midi, n);
    else this.userKeys.delete(midi);
  }

  /** Sự kiện từ đàn MIDI (thật, hoặc giả lập qua __piem.midiInject — cùng một đường). */
  midiEvent(e: MidiInputEvent): void {
    if (e.type === 'pedal') {
      this.pedal = e.down;
      if (!e.down) {
        for (const midi of this.sustained) this.deps.sampler.noteOff(midi);
        this.sustained.clear();
      }
      return;
    }
    if (e.type === 'on') this.down(e.midi, e.velocity, 'midi', e.time);
    else this.up(e.midi, 'midi');
  }

  /** Nhả mọi phím của một nguồn (vd. ngắt đàn MIDI khi đang giữ phím). */
  releaseSource(source: InputSource): void {
    for (const key of [...this.held.keys()]) {
      const [src, midi] = key.split(':');
      if (src === source) this.up(Number(midi), source);
    }
    if (source === 'midi') this.midiEvent({ type: 'pedal', down: false, time: performance.now() });
  }

  setPlayMidiThrough(on: boolean): void {
    if (on === this.playMidiThrough) return;
    this.playMidiThrough = on;
    if (!on) {
      // Tắt giữa chừng: dừng tiếng đang kêu của note MIDI.
      for (const [key, sound] of this.held) {
        const [src, midi] = key.split(':');
        if (src === 'midi' && sound) {
          this.deps.sampler.noteOff(Number(midi));
          this.held.set(key, false);
        }
      }
      for (const midi of this.sustained) this.deps.sampler.noteOff(midi);
      this.sustained.clear();
    }
  }
}
