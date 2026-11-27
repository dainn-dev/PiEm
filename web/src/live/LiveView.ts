// Xem theo giáo viên khi dạy trực tiếp: bài đang mở, bản nhạc / nốt rơi bật hay tắt, vị trí phát.
//
// - LiveBroadcaster (giáo viên): gửi bài đang mở cho phòng (Song + MusicXML của bản nhạc, JSON nén gzip →
//   PUT /live/song) — dùng được mọi nguồn bài (thư viện, MIDI, MusicXML, PDF đã nhận dạng, bài sáng tác); gửi màn hình
//   (`view`) khi đổi và mỗi giây khi đang phát.
// - LiveFollower (học trò, khi bật "Theo giáo viên"): bài mới → tải, nạp như mở bài; `view` → bật / tắt bản nhạc,
//   nốt rơi; phát / dừng / tua / tốc độ theo giáo viên (lệch quá ngưỡng mới tua, khỏi giật). Tiếng của bài đi theo nút
//   "Tiếng" của thanh trực tiếp (mặc định tắt — thường đã nghe giáo viên qua Zoom); nốt vẫn hiện.

import { getLiveSong, putLiveSong } from '../account/api';
import type { PlaybackEngine } from '../audio/types';
import type { Song } from '../core/song';
import type { LiveView } from './LiveConnection';
import type { LiveSession } from './LiveSession';

/** Bài gửi cho phòng. */
export interface PackedSong {
  song: Song;
  /** MusicXML của bản nhạc (null = bài không có bản nhạc). */
  xml: string | null;
  /** `xml` do app dựng từ MIDI. */
  generated?: boolean;
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export function packSong(p: PackedSong): Promise<Uint8Array> {
  return pipe(new TextEncoder().encode(JSON.stringify(p)), new CompressionStream('gzip'));
}

export async function unpackSong(bytes: Uint8Array): Promise<PackedSong> {
  const p = JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip')))) as PackedSong;
  if (!p || !p.song || !Array.isArray(p.song.notes)) throw new Error('bài không hợp lệ');
  return p;
}

/** Gửi `view` khi đang phát mỗi chừng này (ms) để học trò bù trôi. */
const VIEW_EVERY_MS = 1000;
/** Gộp các thay đổi dồn dập (kéo thanh tua) thành một tin mỗi chừng này (ms). */
const VIEW_MIN_GAP_MS = 150;

/** Trạng thái màn hình giáo viên App cung cấp. */
export interface TeacherScreen {
  song: Song | null;
  xml: string | null;
  generated: boolean;
  sheet: boolean;
  falling: boolean;
}

export class LiveBroadcaster {
  private screen: TeacherScreen = { song: null, xml: null, generated: false, sheet: false, falling: false };
  /** Bài (đối tượng Song + xml) đã gửi xong và phiên bản máy chủ trả. */
  private sent: { song: Song; xml: string | null; v: number } | null = null;
  private uploading: Promise<void> | null = null;
  private offs: (() => void)[] = [];
  private timer: number | undefined;
  private lastSend = 0;
  private pending: number | undefined;
  private wasOpen = false;
  private lastRate = 1;

  constructor(
    private session: LiveSession,
    private player: PlaybackEngine,
    private onError: (msg: string) => void,
  ) {
    this.offs.push(
      session.subscribe(() => {
        const open = session.status === 'open';
        // Kết nối (lại): phòng có thể đã trống và bị xoá (mất bài) → gửi lại bài + màn hình.
        if (open && !this.wasOpen) {
          this.sent = null;
          this.sync();
        }
        this.wasOpen = open;
      }),
      player.onChange(() => this.queueView()),
    );
    // Đang phát: gửi đều để học trò bù trôi; đổi tốc độ (không phát sự kiện onChange) cũng gửi.
    this.timer = window.setInterval(() => {
      if (this.player.playing || this.player.rate !== this.lastRate) this.sendView();
    }, VIEW_EVERY_MS);
  }

  /** App báo màn hình đổi (bài, bản nhạc, nốt rơi). */
  setScreen(screen: TeacherScreen): void {
    this.screen = screen;
    this.sync();
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs = [];
    window.clearInterval(this.timer);
    window.clearTimeout(this.pending);
  }

  private sync(): void {
    if (this.session.status !== 'open') return;
    const { song, xml } = this.screen;
    if (song && (this.sent?.song !== song || this.sent.xml !== xml) && !this.uploading) {
      this.uploading = this.upload().finally(() => {
        this.uploading = null;
        // Đổi bài lần nữa trong lúc đang gửi → gửi bài mới nhất.
        if (this.screen.song && (this.sent?.song !== this.screen.song || this.sent.xml !== this.screen.xml)) this.sync();
      });
    }
    this.sendView();
  }

  private async upload(): Promise<void> {
    const { song, xml, generated } = this.screen;
    if (!song) return;
    try {
      const data = await packSong({ song, xml, generated });
      const v = await putLiveSong(this.session.classId, data, song.name);
      this.sent = { song, xml, v };
      this.sendView();
    } catch (e) {
      this.onError(e instanceof Error ? e.message : String(e));
    }
  }

  private queueView(): void {
    const wait = VIEW_MIN_GAP_MS - (performance.now() - this.lastSend);
    if (wait <= 0) this.sendView();
    else if (this.pending === undefined) {
      this.pending = window.setTimeout(() => {
        this.pending = undefined;
        this.sendView();
      }, wait);
    }
  }

  private sendView(): void {
    if (this.session.status !== 'open') return;
    this.lastSend = performance.now();
    const p = this.player;
    this.lastRate = p.rate;
    // Bài đang mở chưa gửi xong → học trò chờ (song = null nghĩa là "chưa có bài").
    const v = this.sent && this.sent.song === this.screen.song ? this.sent.v : null;
    this.session.sendView({
      sheet: this.screen.sheet,
      falling: this.screen.falling,
      song: v,
      time: Math.max(0, p.time),
      playing: p.playing,
      rate: p.rate,
    });
  }
}

/** Việc App làm cho học trò xem theo giáo viên. */
export interface FollowerHost {
  /** Nạp bài giáo viên gửi (như mở bài). */
  applySong(p: PackedSong): void;
  /** Bật / tắt bản nhạc, nốt rơi theo giáo viên (null = thôi theo, về lựa chọn của học trò). */
  setView(view: { sheet: boolean; falling: boolean } | null): void;
  /** Vào chế độ chỉ nghe (không Chờ / Luyện tập — phát theo giáo viên). */
  listenMode(): void;
  onError(msg: string): void;
}

/** Lệch vị trí quá ngần này (giây) khi đang phát thì tua theo giáo viên. */
const DRIFT_PLAYING = 0.35;
const DRIFT_PAUSED = 0.05;

export class LiveFollower {
  /** Phiên bản bài đã nạp. */
  private loaded: number | null = null;
  private loading: number | null = null;
  private off: () => void;
  private active = false;
  /** Trạng thái tắt tiếng bài trước khi theo (trả lại khi thôi theo). */
  private mutedBefore: boolean | null = null;
  /** Bản nhạc / nốt rơi đã báo App lần cuối (phiên phát sự kiện ở mỗi phím → chỉ báo khi đổi). */
  private shown: string | null = null;

  constructor(
    private session: LiveSession,
    private player: PlaybackEngine & { setPianoMuted(m: boolean): void; readonly isPianoMuted: boolean },
    private host: FollowerHost,
  ) {
    this.off = session.subscribe(() => this.update());
    this.update();
  }

  dispose(): void {
    this.off();
    this.stopFollowing();
  }

  private update(): void {
    const s = this.session;
    const follow = s.follow && s.status === 'open' && s.live && s.view !== null;
    if (!follow) {
      this.stopFollowing();
      return;
    }
    if (!this.active) {
      this.active = true;
      this.mutedBefore = this.player.isPianoMuted;
      this.host.listenMode();
    }
    // Tiếng bài theo nút "Tiếng" của thanh trực tiếp.
    if (this.player.isPianoMuted !== !s.sound) this.player.setPianoMuted(!s.sound);
    const view = s.view!;
    const shown = `${view.sheet}/${view.falling}`;
    if (shown !== this.shown) {
      this.shown = shown;
      this.host.setView({ sheet: view.sheet, falling: view.falling });
    }
    if (view.song !== null && view.song !== this.loaded && view.song !== this.loading && s.song && s.song.v >= view.song) {
      void this.load(s.song.v);
    }
    if (view.song !== null && view.song === this.loaded) this.syncPlayback(view, s.viewAt);
  }

  private async load(v: number): Promise<void> {
    this.loading = v;
    try {
      const p = await unpackSong(await getLiveSong(this.session.classId));
      if (this.loading !== v) return;
      this.host.applySong(p);
      this.loaded = v;
    } catch (e) {
      this.host.onError(e instanceof Error ? e.message : String(e));
    } finally {
      if (this.loading === v) this.loading = null;
    }
    this.update();
  }

  private syncPlayback(view: LiveView, at: number): void {
    const p = this.player;
    if (!p.song) return;
    if (Math.abs(p.rate - view.rate) > 1e-3) p.setRate(view.rate);
    const elapsed = view.playing ? ((performance.now() - at) / 1000) * view.rate : 0;
    const target = Math.min(p.song.duration, view.time + elapsed);
    if (view.playing) {
      if (Math.abs(p.time - target) > DRIFT_PLAYING) p.seek(target);
      if (!p.playing) p.play();
    } else {
      if (p.playing) p.pause();
      if (Math.abs(p.time - target) > DRIFT_PAUSED) p.seek(target);
    }
  }

  private stopFollowing(): void {
    if (!this.active) return;
    this.active = false;
    this.shown = null;
    this.host.setView(null);
    if (this.mutedBefore !== null) this.player.setPianoMuted(this.mutedBefore);
    this.mutedBefore = null;
  }
}
