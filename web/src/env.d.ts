/// <reference types="vite/client" />

/** Phiên bản app (web/package.json, đặt bằng scripts/release.mjs). */
declare const __APP_VERSION__: string;
/** Mã build duy nhất mỗi lần `vite build` (dev: theo lúc khởi động server). */
declare const __BUILD_ID__: string;
/** Thời điểm build (ISO 8601). */
declare const __BUILD_TIME__: string;
/** Repo GitHub chứa bản phát hành ("owner/repo", rỗng nếu chưa cấu hình) — bản Android tìm APK mới ở đây. */
declare const __RELEASE_REPO__: string;
