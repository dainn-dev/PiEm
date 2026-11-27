// Dạy trực tiếp ở phía app: một phiên trong phòng của lớp, cho cả giáo viên lẫn học trò.
//
// - Người đang phát (giáo viên; hoặc học trò được giáo viên cho chia sẻ): nghe mọi phím của mình (đàn MIDI, chuột, bàn
//   phím máy tính, micro) + pedal, gửi cho phòng. Mỗi lần thành người phát (kết nối lại, được duyệt, giáo viên lấy lại
//   quyền): "reset" rồi gửi lại các phím đang giữ → cả lớp luôn thấy đúng trạng thái.
// - Những người khác: nhận phím của người đang phát → phím sáng màu giáo viên (PlaybackVisualizer.teacherDown), bàn tay
//   ảo theo phím đó, tuỳ chọn phát tiếng qua sampler (mặc định tắt: thường đã nghe tiếng qua Zoom).
// - Danh sách người trong phòng (giơ tay, xin / đang chia sẻ), chat. Chat chỉ giữ trong bộ nhớ của phiên: rời lớp là mất
//   (máy chủ cũng không lưu).
//
// Phát sự kiện thay đổi (subscribe) cho giao diện React (LiveBar, LivePanel).

import type { PianoSampler } from '../audio/PianoSampler';
import type { TappedInputRouter } from '../compose/ComposeController';
import type { HandsController } from '../scene/hands/HandsController';
import type { PlaybackVisualizer } from '../scene/PlaybackVisualizer';
import { LiveConnection, MAX_CHAT_CHARS, type LiveConnStatus, type LiveIn, type LivePersonIn, type LiveRole, type LiveView } from './LiveConnection';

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
/** Giữ tối đa chừng này tin chat trong phiên. */
const MAX_CHAT = 300;

export type LivePerson = LivePersonIn & { me: boolean };

export interface LiveChatMessage {
  /** Số thứ tự trong phiên (khoá React). */
  id: number;
  from: string;
  name: string;
  role: LiveRole;
  text: string;
  at: number;
  mine: boolean;
}

export interface LiveDeps {
  router: TappedInputRouter;
  visualizer: PlaybackVisualizer;
  hands: HandsController;
  sampler: PianoSampler;
}

export class LiveSession extends Emitter {
  /** Tài khoản của mình trong phòng (máy chủ báo khi vào). */
  me: string | null = null;
  /** Số kết nối học trò (giáo viên). */
  viewers = 0;
  /** Giáo viên đang ở trong phòng. */
  live = false;
  teacher = '';
  /** Học trò đang chia sẻ phím đàn (null = giáo viên phát) và tên của họ. */
  src: string | null = null;
  presenter: string | null = null;
  /** Người trong phòng: giáo viên trước, rồi người giơ tay (giơ trước trước), rồi những người khác theo thứ tự vào. */
  people: LivePerson[] = [];
  chat: LiveChatMessage[] = [];
  /** Tổng số tin chat đã nhận trong phiên (đếm tin chưa đọc). */
  chatCount = 0;
  /** Phím của người đang phát đang hiện trên đàn của mình → lực bấm (1..127). */
  readonly keys = new Map<number, number>();
  /** Phát tiếng phím của người đang phát trên máy này. */
  sound = false;
  /** Thông báo ngắn về việc xin chia sẻ (vd. giáo viên từ chối), null = không có. */
  shareNote: string | null = null;
  /** Bài giáo viên đã gửi cho phòng (phiên bản + tên), null = chưa có. */
  song: { v: number; name: string } | null = null;
  /** Màn hình giáo viên đang xem (tin `view` mới nhất) và lúc nhận (performance.now, để bù thời gian khi đang phát). */
  view: LiveView | null = null;
  viewAt = 0;
  /** Học trò xem theo giáo viên (bài, bản nhạc, nốt rơi, vị trí phát) — mặc định bật. */
  follow = true;

  private conn: LiveConnection;
  private offs: (() => void)[] = [];
  private pedal = false;
  /** Pedal của chính mình (gửi lại khi thành người phát). */
  private myPedal = false;
  /** Phím đã nhả nhưng còn ngân vì pedal (chỉ khi phát tiếng). */
  private sustained = new Set<number>();
  /** Đã gửi "reset" + phím đang giữ cho lần làm người phát này chưa. */
  private sentAsSource = false;
  private chatSeq = 0;

  constructor(
    readonly classId: string,
    readonly className: string,
    readonly role: LiveRole,
    private deps: LiveDeps,
  ) {
    super();
    this.conn = new LiveConnection(classId, role);
    this.conn.onStatus = (s) => {
      // Mất kết nối: không giữ phím "treo" trên màn hình; nối lại thì máy chủ gửi trạng thái đầy đủ.
      if (s !== 'open') {
        this.clear();
        this.sentAsSource = false;
      }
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

  /** Mình đang được phát phím cho cả lớp. */
  get broadcasting(): boolean {
    return this.role === 'teacher' ? this.src === null : this.src !== null && this.src === this.me;
  }

  /** Đàn của mình đang hiện phím của người khác (bàn tay ảo theo phím đó, không theo phím của mình). */
  get watching(): boolean {
    return this.role === 'teacher' ? this.src !== null : !this.broadcasting;
  }

  get mine(): LivePerson | undefined {
    return this.people.find((p) => p.me);
  }

  start(): void {
    // Cùng một phím có thể được giữ bởi hai nguồn (chuột + đàn): chỉ gửi khi nguồn đầu nhấn / nguồn cuối nhả.
    const { router } = this.deps;
    this.offs.push(
      router.tap((e) => {
        if (!this.broadcasting || e.midi < 21 || e.midi > 108) return;
        if (e.type === 'on') {
          if (router.userKeys.get(e.midi) === 1) this.conn.send({ t: 'on', m: e.midi, v: vel127(e.velocity) });
        } else if (!router.userKeys.has(e.midi)) this.conn.send({ t: 'off', m: e.midi });
      }),
      router.tapPedal((down) => {
        this.myPedal = down;
        if (this.broadcasting) this.conn.send({ t: 'pedal', d: down });
      }),
    );
    this.conn.start();
  }

  stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
    if (this.broadcasting) this.conn.send({ t: 'reset' });
    this.conn.stop();
    this.clear();
    this.live = false;
    this.people = [];
    this.chat = [];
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

  // ───────────────────────── xem theo giáo viên ─────────────────────────

  /** Học trò bật / tắt xem theo giáo viên. */
  setFollow(on: boolean): void {
    if (on === this.follow) return;
    this.follow = on;
    this.emit();
  }

  /** Giáo viên gửi màn hình đang xem. */
  sendView(view: LiveView): void {
    this.conn.send({ t: 'view', ...view });
  }

  // ───────────────────────── giơ tay, chia sẻ, chat ─────────────────────────

  raiseHand(up: boolean): void {
    this.conn.send({ t: 'hand', up });
  }

  /** Học trò xin chia sẻ phím đàn (on) / thôi xin hoặc dừng chia sẻ (off). */
  requestShare(on: boolean): void {
    this.shareNote = null;
    this.conn.send({ t: 'share', on });
    this.emit();
  }

  grant(uid: string): void {
    this.conn.send({ t: 'grant', u: uid });
  }

  deny(uid: string): void {
    this.conn.send({ t: 'deny', u: uid });
  }

  /** Giáo viên dừng chia sẻ của học trò, phát lại phím của mình. */
  revoke(): void {
    this.conn.send({ t: 'revoke' });
  }

  lowerHand(uid: string): void {
    this.conn.send({ t: 'lower', u: uid });
  }

  /** Gửi tin chat; trả false nếu không gửi được (rỗng, quá dài, chưa kết nối). */
  sendChat(text: string): boolean {
    const s = text.trim();
    if (!s || [...s].length > MAX_CHAT_CHARS || this.status !== 'open') return false;
    this.conn.send({ t: 'chat', text: s });
    return true;
  }

  // ───────────────────────── tin của máy chủ ─────────────────────────

  private handle(msg: LiveIn): void {
    switch (msg.t) {
      case 'welcome':
        this.me = msg.me;
        break;
      case 'viewers':
        this.viewers = msg.n;
        break;
      case 'state':
        this.clear();
        this.live = msg.on;
        this.teacher = msg.teacher;
        this.src = msg.src ?? null;
        this.presenter = msg.presenter ?? null;
        if (this.watching) {
          for (const [m, v] of msg.keys) this.down(m, v);
          this.setPedal(msg.pedal);
        }
        this.syncSource();
        break;
      case 'roster':
        this.setPeople(msg.people);
        break;
      case 'chat':
        this.chat.push({ id: ++this.chatSeq, from: msg.from, name: msg.name, role: msg.role, text: msg.text, at: msg.at, mine: msg.from === this.me });
        if (this.chat.length > MAX_CHAT) this.chat.splice(0, this.chat.length - MAX_CHAT);
        this.chatCount++;
        break;
      case 'song':
        this.song = { v: msg.v, name: msg.name };
        break;
      case 'view': {
        const { t: _t, ...view } = msg;
        this.view = view;
        this.viewAt = performance.now();
        break;
      }
      case 'on':
        if (this.watching) this.down(msg.m, msg.v);
        break;
      case 'off':
        if (this.watching) this.up(msg.m);
        break;
      case 'pedal':
        if (this.watching) this.setPedal(msg.d);
        break;
      default:
        return;
    }
    this.emit();
  }

  /** Vừa thành người phát → "reset" rồi gửi lại phím / pedal đang giữ; thôi phát → lần sau gửi lại. */
  private syncSource(): void {
    if (!this.broadcasting) {
      this.sentAsSource = false;
      return;
    }
    if (this.sentAsSource) return;
    this.sentAsSource = true;
    this.conn.send({ t: 'reset' });
    for (const midi of this.deps.router.userKeys.keys()) {
      if (midi >= 21 && midi <= 108) this.conn.send({ t: 'on', m: midi, v: 80 });
    }
    if (this.myPedal) this.conn.send({ t: 'pedal', d: true });
  }

  private setPeople(list: LivePersonIn[]): void {
    const before = this.mine?.share ?? null;
    const order = new Map(list.map((p, i) => [p.id, i]));
    const rank = (p: LivePersonIn) => (p.role === 'teacher' ? 0 : p.hand !== null ? 1 : 2);
    this.people = list
      .map((p) => ({ ...p, me: p.id === this.me }))
      .sort((a, b) => rank(a) - rank(b) || (a.hand ?? 0) - (b.hand ?? 0) || order.get(a.id)! - order.get(b.id)!);
    // Học trò: đang xin mà bị bỏ khỏi danh sách xin (không thành người chia sẻ) = giáo viên từ chối.
    const after = this.mine?.share ?? null;
    if (this.role === 'student' && before === 'asked' && after === null) this.shareNote = 'denied';
    else if (after !== null) this.shareNote = null;
  }

  // ───────────────────────── hiện phím của người đang phát ─────────────────────────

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

  /** Nhả mọi phím đang hiện của người phát (không đổi `live`). */
  private clear(): void {
    for (const m of [...this.keys.keys()]) this.up(m);
    this.setPedal(false);
    this.deps.visualizer.teacherClear();
  }
}
