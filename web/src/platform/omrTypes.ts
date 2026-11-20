// Hợp đồng dịch vụ OMR (PDF/ảnh bản nhạc → MusicXML bằng Audiveris).
// Desktop: chạy Audiveris cục bộ qua lệnh Tauri. Web: gửi lên server (apps/server, axum).

export interface OmrAvailability {
  ok: boolean;
  /** Lý do không dùng được (tiếng Việt), vd "Chưa cài Audiveris" / "Không kết nối được server OMR". */
  reason?: string;
  /** Phiên bản / nơi chạy để hiển thị, vd "Audiveris 5.11 (máy này)". */
  engine?: string;
}

export interface OmrProgress {
  stage: 'queued' | 'loading' | 'recognizing' | 'exporting' | 'done';
  /** Mô tả ngắn tiếng Việt, vd "Đang nhận dạng trang 2/3". */
  message: string;
  /** 0..1 nếu ước lượng được. */
  fraction?: number;
  /** Giây đã chạy. */
  elapsed: number;
}

export interface OmrResult {
  /** Nội dung MusicXML nén (.mxl, zip) như Audiveris xuất ra. */
  mxl: Uint8Array;
  /** Tên gợi ý, vd "bai-hat.mxl". */
  name: string;
  /** true nếu lấy từ cache (cùng nội dung PDF đã nhận dạng trước đó). */
  cached: boolean;
  elapsed: number;
}

export interface OmrService {
  availability(): Promise<OmrAvailability>;
  /** Ném Error (tiếng Việt) nếu thất bại; ném DOMException 'AbortError' nếu bị huỷ qua signal. */
  transcribe(file: File, onProgress: (p: OmrProgress) => void, signal?: AbortSignal): Promise<OmrResult>;
  /**
   * Mở MusicXML bằng MuseScore để sửa (desktop: tìm MuseScore, không có thì mở bằng ứng dụng mặc định;
   * web: tải file về). Trả về đường dẫn file đã ghi (desktop) để app theo dõi / import lại.
   */
  openForEditing(mxl: Uint8Array, name: string): Promise<string | null>;
}
