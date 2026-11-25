import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json';
import release from '../release.config.json';
import { seoPlugin } from './seo-plugin';

// Phiên bản app (đặt bằng `node scripts/release.mjs --version x.y.z`) + mã build duy nhất mỗi lần build.
// Bản web so mã build trong /version.json với bản đang chạy để biết đã có bản mới (xem platform/updater.ts).
// Android có dãy phiên bản riêng (tauri.android.conf.json): scripts/android-release.mjs đặt PIEM_APP_VERSION khi build.
const ENV = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const VERSION: string = ENV.PIEM_APP_VERSION || pkg.version;
const BUILD_TIME = new Date().toISOString();
const BUILD_ID = `${VERSION}+${BUILD_TIME.replace(/\D/g, '').slice(0, 14)}`;
// Repo GitHub chứa bản phát hành (release.config.json, đặt bằng `release.mjs setup-github`): bản Android tìm APK mới ở đây.
const RELEASE_REPO: string = (release as { github?: string }).github ?? '';

function versionFile(): Plugin {
  return {
    name: 'piem-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version: VERSION, build: BUILD_ID, time: BUILD_TIME }) + '\n',
      });
    },
  };
}

// Tauri cần cổng cố định (devUrl trong tauri.conf.json).
export default defineConfig({
  plugins: [react(), versionFile(), seoPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(VERSION),
    __BUILD_ID__: JSON.stringify(BUILD_ID),
    __BUILD_TIME__: JSON.stringify(BUILD_TIME),
    __RELEASE_REPO__: JSON.stringify(RELEASE_REPO),
  },
  publicDir: '../assets', // assets/models/piano.glb → /models/piano.glb
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    // Server OMR cho bản web (apps/server, `npm run server`).
    proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true } },
  },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
});
