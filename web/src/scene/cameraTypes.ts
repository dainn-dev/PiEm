// Hợp đồng giữa CameraRig (scene) và UI (minimap, nút chế độ camera).

/**
 * - follow: tự căn theo dải note sắp chơi (cửa sổ vài giây tới), có vùng đệm chống giật.
 * - song:   cố định theo dải note của cả bài.
 * - free:   người dùng tự điều khiển (OrbitControls); minimap vẫn kéo được khung.
 */
export type CameraMode = 'follow' | 'song' | 'free';

/** Góc nhìn đặt sẵn. */
export type ViewPreset = 'player' | 'top' | 'side';

export interface CameraRigApi {
  readonly mode: CameraMode;
  readonly preset: ViewPreset;
  setMode(mode: CameraMode): void;
  setPreset(preset: ViewPreset): void;

  /** Dải phím (midi thấp, cao) đang nằm trong khung hình, cập nhật mỗi frame. Minimap vẽ khung này. */
  readonly viewRange: [number, number];

  /**
   * Đưa khung hình tới dải [lo, hi] (người dùng bấm/kéo trên minimap).
   * Ở chế độ follow/song: chuyển sang free rồi căn khung tới dải đó.
   */
  focusRange(lo: number, hi: number): void;

  /** Khoá camera: chạm / kéo / lăn chuột không xoay, kéo hay zoom camera nữa (tự căn khung theo bài vẫn chạy). */
  readonly locked: boolean;
  setLocked(locked: boolean): void;

  /** Gọi khi mode/preset/khoá đổi. Trả về hàm huỷ đăng ký. */
  onChange(cb: () => void): () => void;
  dispose(): void;
}
