// Build APK Android (arm64) ký bằng khoá phát hành riêng (~/.tauri/piem-android.jks, mật khẩu DPAPI).
//
//   node scripts/android-release.mjs [--version 1.0.1] [--publish --notes "…"] [--install]
//     --version  đặt phiên bản Android (apps/desktop/src-tauri/tauri.android.conf.json) — dãy số riêng, độc lập với
//                bản máy tính (tauri.conf.json, scripts/release.mjs). Không có thì dùng phiên bản đang ghi trong file.
//     --publish  tạo GitHub Release `android-v<version>` (không đánh dấu latest — release máy tính giữ latest.json)
//                kèm APK + thông báo giấy phép; app Android tìm bản mới theo tag android-v*.
//     --install  adb install -r lên thiết bị đang kết nối
//
// Trước khi build chạy scripts/licenses.mjs --check (giấy phép không hợp → dừng); sau build chép
// THIRD_PARTY_NOTICES.txt, LICENSE.txt, EULA.txt vào release/android/ cạnh APK.
//
// Cần: ANDROID_HOME (SDK có NDK), JDK (JAVA_HOME — nếu trỏ vào ...\bin sẽ tự bỏ \bin), Windows Developer Mode.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSecret, SECRETS } from './secrets.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const die = (msg) => {
  console.error(`✖ ${msg}`);
  process.exit(1);
};

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const arg = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null;
};

// Phiên bản Android: file riêng, Tauri gộp vào tauri.conf.json khi build Android (versionName / versionCode của APK).
const ANDROID_CONF = join(ROOT, 'apps/desktop/src-tauri/tauri.android.conf.json');
const androidConf = existsSync(ANDROID_CONF) ? JSON.parse(readFileSync(ANDROID_CONF, 'utf8')) : {};
const wanted = arg('version');
if (wanted) {
  if (!/^\d+\.\d+\.\d+$/.test(wanted)) die(`phiên bản không hợp lệ: ${wanted} (dạng 1.2.3)`);
  androidConf.version = wanted;
  writeFileSync(ANDROID_CONF, JSON.stringify(androidConf, null, 2) + '\n');
  console.log(`✔ phiên bản Android → ${wanted}`);
}
const version = androidConf.version;
if (!version) die(`chưa có phiên bản Android trong ${ANDROID_CONF} (chạy với --version 1.0.0)`);

const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
if (!sdk || !existsSync(sdk)) die('chưa đặt ANDROID_HOME (thư mục Android SDK)');
const ndkDir = join(sdk, 'ndk');
const ndk = process.env.NDK_HOME ?? (existsSync(ndkDir) ? join(ndkDir, readdirSync(ndkDir).sort().at(-1)) : null);
if (!ndk || !existsSync(ndk)) die('không thấy NDK (cài qua SDK Manager hoặc đặt NDK_HOME)');
let java = process.env.JAVA_HOME ?? '';
if (/[\\/]bin[\\/]?$/i.test(java)) java = java.replace(/[\\/]bin[\\/]?$/i, '');
if (!java || !existsSync(join(java, 'bin'))) die('JAVA_HOME phải trỏ tới thư mục gốc JDK');

if (!existsSync(SECRETS.android.key)) die(`không thấy keystore ${SECRETS.android.key}`);
const password = loadSecret('android');
if (!password) die('không đọc được mật khẩu keystore (scripts/secrets.mjs)');

const env = {
  ...process.env,
  ANDROID_HOME: sdk,
  NDK_HOME: ndk,
  JAVA_HOME: java,
  PIEM_ANDROID_KEYSTORE: SECRETS.android.key,
  PIEM_ANDROID_KEYSTORE_PASSWORD: password,
  // Bản web nhúng trong APK mang phiên bản Android (vite.config.ts đọc biến này).
  PIEM_APP_VERSION: version,
};
const run = (cmd, opts = {}) => spawnSync(cmd, { cwd: ROOT, env, stdio: 'inherit', shell: true, ...opts });

// Kiểm giấy phép phần đóng gói + sinh assets/THIRD_PARTY_NOTICES.txt (nằm trong APK qua web/dist) trước khi build.
if (spawnSync(process.execPath, [join(ROOT, 'scripts/licenses.mjs'), '--check'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) {
  die('kiểm giấy phép thất bại (xem danh sách ở trên) — sửa rồi chạy lại');
}

console.log(`… tauri android build (NDK ${ndk.split(/[\\/]/).at(-1)}, JDK ${java})`);
if (run('npx tauri android build --apk --target aarch64').status !== 0) die('build Android thất bại');

const built = join(ROOT, 'apps/desktop/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk');
if (!existsSync(built)) die(`không thấy APK đã ký: ${built} (Gradle có nhận PIEM_ANDROID_KEYSTORE không?)`);
const outDir = join(ROOT, 'release', 'android');
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `PiEm-android-${version}-arm64.apk`);
copyFileSync(built, out);
// Thông báo giấy phép đi kèm APK trong thư mục phát hành.
for (const [src, name] of [
  ['assets/THIRD_PARTY_NOTICES.txt', 'THIRD_PARTY_NOTICES.txt'],
  ['LICENSE', 'LICENSE.txt'],
  ['legal/EULA.txt', 'EULA.txt'],
]) {
  if (!existsSync(join(ROOT, src))) die(`thiếu ${src} (chạy node scripts/licenses.mjs)`);
  copyFileSync(join(ROOT, src), join(outDir, name));
}

const buildTools = join(sdk, 'build-tools');
const apksigner = join(buildTools, readdirSync(buildTools).sort().at(-1), process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
const v = spawnSync(`"${apksigner}" verify --print-certs "${out}"`, { env, shell: true, encoding: 'utf8' });
if (v.status !== 0) die(`APK chưa ký đúng: ${v.stderr}`);
console.log(`✔ ${out}\n  ${v.stdout.split('\n').slice(0, 2).join('\n  ')}`);

if (flag('publish')) {
  const repo = JSON.parse(readFileSync(join(ROOT, 'release.config.json'), 'utf8')).github;
  if (!repo) die('chưa cấu hình GitHub (release.config.json)');
  const tag = `android-v${version}`;
  const notesFile = join(outDir, 'NOTES.md');
  writeFileSync(notesFile, arg('notes') || `PiEm Android ${version}`);
  const files = [out, ...['THIRD_PARTY_NOTICES.txt', 'LICENSE.txt', 'EULA.txt'].map((f) => join(outDir, f))];
  // --latest=false: "latest" của repo dành cho bản máy tính (endpoint latest.json của trình cập nhật desktop).
  const r = spawnSync('gh', ['release', 'create', tag, ...files, '--repo', repo, '--title', `PiEm Android ${version}`, '--notes-file', notesFile, '--latest=false'], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) die(`không tạo được GitHub Release ${tag} (đã có tag này? dùng phiên bản mới)`);
  console.log(`✔ https://github.com/${repo}/releases/tag/${tag}`);
}

if (flag('install')) {
  const adb = join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
  if (run(`"${adb}" install -r "${out}"`).status !== 0) {
    die('cài thất bại — nếu máy đang có bản ký bằng khoá khác (vd. khoá debug), gỡ trước: adb uninstall dev.piem.desktop');
  }
}
