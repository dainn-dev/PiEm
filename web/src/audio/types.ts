import type { Hand, Song } from '../core/song';

export interface PlayOptions {
  /** Người dùng bấm Phát: đếm vào một ô nhịp trước (nếu đang bật đếm vào). Chế độ Chờ phím phát tiếp thì không. */
  countIn?: boolean;
}

/**
 * Bộ phát bản nhạc. Đồng hồ chính là AudioContext.currentTime;
 * `time` là vị trí trong bản nhạc (giây, theo tempo gốc) và được UI đọc mỗi frame.
 */
export interface PlaybackEngine {
  readonly song: Song | null;
  readonly playing: boolean;
  /** Vị trí hiện tại trong bản nhạc (giây). Đọc mỗi frame để vẽ phím. */
  readonly time: number;
  /** Tốc độ phát: 0.25..1.5 (1 = tempo gốc). */
  readonly rate: number;
  readonly loop: [number, number] | null;

  load(song: Song): void; // dừng, về 0
  play(opts?: PlayOptions): void; // phải gọi trong sự kiện người dùng lần đầu (mở khoá AudioContext)
  pause(): void;
  seek(time: number): void;
  setRate(rate: number): void;
  setLoop(range: [number, number] | null): void;
  /** Tắt tiếng một tay (note vẫn hiển thị nhưng không phát). */
  setHandMuted(hand: Hand, muted: boolean): void;
  isHandMuted(hand: Hand): boolean;

  /** Gọi khi play/pause/seek/load/kết thúc bài. Trả về hàm huỷ đăng ký. */
  onChange(cb: () => void): () => void;
  dispose(): void;
}

/** Một tiếng (nốt) của bài đang hoặc sắp kêu. Player giữ handle này để nhả đúng tiếng của mình. */
export interface Voice {
  readonly midi: number;
  /** Thời điểm bắt đầu (theo đồng hồ `now()` của sink). */
  readonly start: number;
  /** Đã kêu xong / đã bị dừng hẳn. */
  readonly ended: boolean;
}

/**
 * Nơi Player gửi tiếng của bài: PianoSampler (Web Audio) hoặc MidiOutSink (MIDI ra đàn điện).
 * Mọi tham số `time` theo đồng hồ `now()` (giây) của chính sink đó; Player không giả định đồng hồ nào.
 */
export interface VoiceSink {
  /** false → Player giữ nguyên vị trí, chờ (vd. mẫu âm chưa nạp xong). */
  readonly loaded: boolean;
  now(): number;
  /** Độ trễ từ lúc lên lịch đến lúc nghe thấy (giây). */
  outputLatency(): number;
  /** Gọi trong sự kiện người dùng (mở khoá AudioContext). */
  unlock(): void;
  /** Phát một nốt lúc `time` (mặc định: ngay). null = không phát được. */
  play(midi: number, velocity: number, time?: number): Voice | null;
  /** Nhả lúc `time`; lịch sớm hơn thay lịch cũ, muộn hơn bị bỏ qua; nhả trước lúc bắt đầu = huỷ. */
  release(voice: Voice, time?: number, fast?: boolean): void;
  /** Nhả mọi tiếng của sink. */
  releaseAll(time?: number, fast?: boolean): void;
  /**
   * (Tuỳ chọn, sink MIDI) Sink con phát trên kênh MIDI khác, gửi program change `program` (0..127) trước khi phát.
   * Player dùng cho các bè đệm khi đầu ra là đàn MIDI. Kênh 9 (trống) không gửi program change.
   */
  forChannel?(channel: number, program: number): VoiceSink;
  /** (Tuỳ chọn, sink MIDI) Gửi control change trên kênh của sink (vd. CC7 âm lượng, CC10 pan). */
  control?(cc: number, value: number, time?: number): void;
}

/** Trộn âm của một bè đệm (InstrumentRack.setPartMix / Player.setPartMix). */
export interface PartMix {
  /** 0..1 */
  volume: number;
  /** −1 (trái) .. 1 (phải) */
  pan: number;
  muted: boolean;
}
