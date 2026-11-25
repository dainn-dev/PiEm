// Dạy trực tiếp ở phía app.
//
// - LiveTeacher: nghe mọi phím người chơi (đàn MIDI, chuột, bàn phím máy tính, micro) + pedal, gửi cho phòng của lớp.
//   Mỗi lần kết nối (lại): "reset" rồi gửi lại các phím đang giữ → học trò luôn thấy đúng trạng thái.
// - LiveViewer: học trò nhận phím của giáo viên → phím sáng màu giáo viên (PlaybackVisualizer.teacherDown), bàn tay ảo
//   theo phím giáo viên, tuỳ chọn phát tiếng qua sampler (mặc định tắt: học trò thường đã nghe tiếng qua Zoom).
//
// Cả hai phát sự kiện thay đổi (subscribe) cho thanh trạng thái React (LiveBar).

import type { PianoSampler } from '../audio/PianoSampler';
import type { TappedInputRouter } from '../compose/ComposeController';
import type { HandsController } from '../scene/hands/HandsController';
import type { PlaybackVisualizer } from '../scene/PlaybackVisualizer';
import { LiveConnection, type LiveConnStatus, type LiveIn } from './LiveConnection';

class Emitter {
  private subs = new Set<() => void>();
  subscribe(fn: () => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }
  protected emit(): void {
    for (const fn of [...this.subs]) fn();
  }
}

/** Lực bấm 0..1 → 1..127. */
const vel127 = (v: number) => Math.max(1, Math.min(127, Math.round(v * 127)));

export class LiveTeacher extends Emitter {
  readonly role = 'teacher' as const;
  viewers = 0;
  private conn: LiveConnection;
  private offs: (() => void)[] = [];
  private pedal = false;

  constructor(
    readonly classId: string,
    readonly className: string,
    private router: TappedInputRouter,
  ) {
    super();
    this.conn = new LiveConnection(classId, 'teacher');
    this.conn.onStatus = () => this.emit();
    this.conn.onMessage = (msg) => {
      if (msg.t === 'viewers') {
        this.viewers = msg.n;
        this.emit();
      }
    };
    this.conn.onOpen = () => {
      this.conn.send({ t: 'reset' });
      for (const midi of this.router.userKeys.keys()) this.conn.send({ t: 'on', m: midi, v: 80 });
      if (this.pedal) this.conn.send({ t: 'pedal', d: true });
    };
  }

  get status(): LiveConnStatus {
    return this.conn.status;
  }

  get error(): string | null {
    return this.conn.error;
  }

  start(): void {
    // Cùng một phím có thể được giữ bởi hai nguồn (chuột + đàn): chỉ gửi khi nguồn đầu nhấn / nguồn cuối nhả.
    this.offs.push(
      this.router.tap((e) => {
        if (e.midi < 21 || e.midi > 108) return;
        if (e.type === 'on') {
          if (this.router.userKeys.get(e.midi) === 1) this.conn.send({ t: 'on', m: e.midi, v: vel127(e.velocity) });
        } else if (!this.router.userKeys.has(e.midi)) this.conn.send({ t: 'off', m: e.midi });
      }),
      this.router.tapPedal((down) => {
        this.pedal = down;
        this.conn.send({ t: 'pedal', d: down });
      }),
    );
    this.conn.start();
  }

  stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.conn.send({ t: 'reset' });
    this.conn.stop();
    this.emit();
  }
}

export interface ViewerDeps {
  visualizer: PlaybackVisualizer;
  hands: HandsController;
  sampler: PianoSampler;
}

export class LiveViewer extends Emitter {
  readonly role = 'student' as const;
  /** Giáo viên đang phát. */
  live = false;
  teacher = '';
  /** Phím giáo viên đang giữ → lực bấm (1..127). */
  readonly keys = new Map<number, number>();
  /** Phát tiếng phím của giáo viên trên máy này. */
  sound = false;
  private conn: LiveConnection;
  private pedal = false;
  /** Phím đã nhả nhưng còn ngân vì pedal (chỉ khi phát tiếng). */
  private sustained = new Set<number>();

  constructor(
    readonly classId: string,
    readonly className: string,
    private deps: ViewerDeps,
  ) {
    super();
    this.conn = new LiveConnection(classId, 'student');
    this.conn.onStatus = (s) => {
      // Mất kết nối: không giữ phím "treo" trên màn hình; nối lại thì máy chủ gửi trạng thái đầy đủ.
      if (s !== 'open') this.clear();
      this.emit();
    };
    this.conn.onMessage = (msg) => this.handle(msg);
  }

  get status(): LiveConnStatus {
    return this.conn.status;
  }

  get error(): string | null {
    return this.conn.error;
  }

  start(): void {
    this.conn.start();
  }

  stop(): void {
    this.conn.stop();
    this.clear();
    this.live = false;
    this.emit();
  }

  setSound(on: boolean): void {
    if (on === this.sound) return;
    this.sound = on;
    const { sampler } = this.deps;
    if (on) sampler.unlock();
    else {
      for (const m of this.keys.keys()) sampler.noteOff(m);
      for (const m of this.sustained) sampler.noteOff(m);
      this.sustained.clear();
    }
    this.emit();
  }

  private handle(msg: LiveIn): void {
    switch (msg.t) {
      case 'state':
        this.clear();
        this.live = msg.on;
        this.teacher = msg.teacher;
        for (const [m, v] of msg.keys) this.down(m, v);
        this.setPedal(msg.pedal);
        break;
      case 'on':
        this.down(msg.m, msg.v);
        break;
      case 'off':
        this.up(msg.m);
        break;
      case 'pedal':
        this.setPedal(msg.d);
        break;
      default:
        return;
    }
    this.emit();
  }

  private down(m: number, v: number): void {
    if (this.keys.has(m)) this.up(m);
    this.keys.set(m, v);
    const { visualizer, hands, sampler } = this.deps;
    visualizer.teacherDown(m);
    hands.inputDown(m);
    if (this.sound) {
      if (this.sustained.delete(m)) sampler.noteOff(m);
      sampler.noteOn(m, v / 127);
    }
  }

  private up(m: number): void {
    if (!this.keys.delete(m)) return;
    const { visualizer, hands, sampler } = this.deps;
    visualizer.teacherUp(m);
    hands.inputUp(m);
    if (this.sound) {
      if (this.pedal) this.sustained.add(m);
      else sampler.noteOff(m);
    }
  }

  private setPedal(d: boolean): void {
    this.pedal = d;
    if (!d) {
      for (const m of this.sustained) this.deps.sampler.noteOff(m);
      this.sustained.clear();
    }
  }

  /** Nhả mọi phím của giáo viên (không đổi `live`). */
  private clear(): void {
    for (const m of [...this.keys.keys()]) this.up(m);
    this.setPedal(false);
    this.deps.visualizer.teacherClear();
  }
}

export type LiveSession = LiveTeacher | LiveViewer;
