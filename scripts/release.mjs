// Phát hành bản desktop có cập nhật tự động (tauri-plugin-updater), đặt trên GitHub Releases.
//
//   node scripts/release.mjs setup-github [owner/repo]
//       Một lần: (cần `gh auth login`) tạo repo PUBLIC chỉ chứa bản phát hành (mặc định <tài-khoản>/piem-releases)
//       nếu chưa có, ghi release.config.json và đặt endpoint updater trong tauri.conf.json.
//   node scripts/release.mjs --version 0.2.0 --notes "Có gì mới…" [--publish]
//       Đặt phiên bản → kiểm giấy phép (scripts/licenses.mjs --check, có vấn đề thì dừng) → build bộ cài NSIS có ký
//       (hiện EULA khi cài) → release/<version>/ (bộ cài, .sig, latest.json, THIRD_PARTY_NOTICES.txt, LICENSE, EULA.txt).
//       --publish: tạo GitHub Release v<version> và tải các file đó lên (latest.json được gắn vào release mới nhất,
//       nên endpoint .../releases/latest/download/latest.json luôn trỏ tới bản mới), rồi gắn + đẩy tag v<version>
//       lên repo mã nguồn để workflow macOS build (sau đó chạy scripts/release-macos.mjs).
//   node scripts/release.mjs --version 0.2.0 --only-version   # chỉ đặt phiên bản
//   --skip-build  dùng bộ cài đã build · --base-url <url>  đặt bộ cài ở máy chủ khác thay vì GitHub
//
// Khoá ký: ~/.tauri/piem-updater.key (PIEM_SIGNING_KEY để đổi), mật khẩu qua scripts/secrets.mjs (DPAPI / env).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSecret, SECRETS } from './secrets.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TAURI_CONF = join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json');
const CONFIG = join(ROOT, 'release.config.json');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name) => process.argv.includes(`--${name}`);
const die = (msg) => {
  console.error(`✖ ${msg}`);
  process.exit(1);
};
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const writeJson = (p, v) => writeFileSync(p, JSON.stringify(v, null, 2) + '\n');
const config = existsSync(CONFIG) ? readJson(CONFIG) : {};

// ── GitHub CLI ──
function ghPath() {
  const candidates = ['gh', 'C:/Program Files/GitHub CLI/gh.exe'];
  for (const c of candidates) if (spawnSync(c, ['--version'], { encoding: 'utf8' }).status === 0) return c;
  die('chưa cài GitHub CLI (winget install GitHub.cli), rồi chạy: gh auth login');
}
function gh(args, opts = {}) {
  const r = spawnSync(ghPath(), args, { cwd: ROOT, encoding: 'utf8', ...opts });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}
const endpointFor = (repo) => `https://github.com/${repo}/releases/latest/download/latest.json`;

/** GitHub không tạo được tag (nên không tạo được release) trong repo chưa có commit nào → thêm README làm commit đầu. */
function ensureInitialCommit(repo) {
  if (gh(['api', `repos/${repo}/commits?per_page=1`, '--jq', 'length']).ok) return;
  const readme = [
    '# PiEm — bản phát hành',
    '',
    'Repo này chỉ chứa bộ cài và tệp cập nhật tự động (`latest.json`) của PiEm, xem mục Releases.',
    '',
  ].join('\n');
  const r = gh([
    'api', '--method', 'PUT', `repos/${repo}/contents/README.md`,
    '-f', 'message=Khởi tạo repo phát hành',
    '-f', `content=${Buffer.from(readme, 'utf8').toString('base64')}`,
  ]);
  if (!r.ok) die(`không tạo được commit đầu tiên cho ${repo}: ${r.err}`);
  console.log(`✔ ${repo}: đã tạo commit đầu tiên (README)`);
}

if (process.argv[2] === 'setup-github') {
  const login = gh(['api', 'user', '--jq', '.login']);
  if (!login.ok) die(`gh chưa đăng nhập — chạy: gh auth login\n${login.err}`);
  const repo = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : `${login.out}/piem-releases`;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) die(`tên repo không hợp lệ: ${repo}`);
  const view = gh(['repo', 'view', repo, '--json', 'visibility', '--jq', '.visibility']);
  if (!view.ok) {
    console.log(`… tạo repo public ${repo} (chỉ chứa bản phát hành)`);
    const c = gh(['repo', 'create', repo, '--public', '--description', 'PiEm — bản phát hành (bộ cài + cập nhật tự động)']);
    if (!c.ok) die(`không tạo được repo: ${c.err}`);
  } else if (view.out !== 'PUBLIC') {
    die(`${repo} đang ${view.out} — updater tải không đăng nhập nên repo chứa Releases phải public`);
  }
  ensureInitialCommit(repo);
  writeJson(CONFIG, { ...config, github: repo });
  const conf = readJson(TAURI_CONF);
  conf.plugins.updater.endpoints = [endpointFor(repo)];
  writeJson(TAURI_CONF, conf);
  console.log(`✔ release.config.json: github = ${repo}`);
  console.log(`✔ endpoint updater: ${endpointFor(repo)}`);
  console.log('  Các bản build từ giờ sẽ hỏi máy chủ này. Phát hành: node scripts/release.mjs --version x.y.z --notes "…" --publish');
  process.exit(0);
}

// ── 1. phiên bản ──
const newVersion = arg('version');
if (newVersion) {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(newVersion)) die(`phiên bản không hợp lệ: ${newVersion}`);
  setVersion(newVersion);
}
const version = readJson(TAURI_CONF).version;
if (flag('only-version')) process.exit(0); // chỉ đặt phiên bản, không build

function setVersion(v) {
  const conf = readJson(TAURI_CONF);
  conf.version = v;
  writeJson(TAURI_CONF, conf);
  for (const pkg of ['package.json', 'web/package.json']) {
    const p = join(ROOT, pkg);
    writeJson(p, { ...readJson(p), version: v });
  }
  // Giữ npm lockfile đồng bộ với cả workspace gốc và workspace web; `npm ci` sẽ từ chối
  // lockfile có version cũ sau khi package.json đã được tăng phiên bản.
  const lockPath = join(ROOT, 'package-lock.json');
  if (existsSync(lockPath)) {
    const lock = readJson(lockPath);
    lock.version = v;
    if (lock.packages?.['']) lock.packages[''].version = v;
    if (lock.packages?.web) lock.packages.web.version = v;
    writeJson(lockPath, lock);
  }
  const cargo = join(ROOT, 'Cargo.toml');
  const text = readFileSync(cargo, 'utf8');
  const next = text.replace(/(\[workspace\.package\][^[]*?\nversion\s*=\s*")[^"]*(")/, `$1${v}$2`);
  if (next === text && !text.includes(`version = "${v}"`)) die('không tìm thấy version trong [workspace.package] của Cargo.toml');
  writeFileSync(cargo, next);
  // Cargo.lock ghi phiên bản của các crate trong workspace: cập nhật ngay (không tải gì), nếu không thì
  // `cargo build --locked` (image piem-server) từ chối build.
  const lock = spawnSync('cargo', ['metadata', '--format-version', '1', '--offline'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe'], // JSON metadata rất lớn (vượt bộ đệm 1 MB của spawnSync) — chỉ cần cập nhật lockfile
    shell: process.platform === 'win32',
  });
  if (lock.status !== 0) die(`không cập nhật được Cargo.lock:\n${lock.stderr}`);
  console.log(`✔ phiên bản → ${v}`);
}

const repo = config.github;
const baseUrl = (arg('base-url') ?? process.env.PIEM_UPDATE_BASE_URL ?? (repo ? `https://github.com/${repo}/releases/download/v${version}` : '')).replace(/\/+$/, '');
if (!baseUrl) die('chưa cấu hình nơi đặt bản phát hành: chạy `node scripts/release.mjs setup-github` hoặc thêm --base-url');
const endpoints = readJson(TAURI_CONF).plugins?.updater?.endpoints ?? [];
if (endpoints.length === 0) console.warn('⚠ plugins.updater.endpoints đang trống: bản này sẽ không tự tìm được bản cập nhật sau.');

// ── 2a. giấy phép: chặn GPL / AGPL / CC-BY-SA / NC / không rõ trong phần đóng gói, sinh THIRD_PARTY_NOTICES ──
// (chạy cả khi --skip-build: tệp thông báo vẫn phải kèm bản phát hành)
if (spawnSync(process.execPath, [join(ROOT, 'scripts/licenses.mjs'), '--check'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) {
  die('kiểm giấy phép thất bại (xem danh sách ở trên) — sửa rồi chạy lại');
}

// ── 2. build có ký ──
if (!flag('skip-build')) {
  const keyPath = process.env.PIEM_SIGNING_KEY ?? SECRETS.updater.key;
  if (!existsSync(keyPath)) die(`không thấy khoá ký ${keyPath}`);
  const env = {
    ...process.env,
    TAURI_SIGNING_PRIVATE_KEY: readFileSync(keyPath, 'utf8').trim(),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: loadSecret('updater') ?? '',
  };
  console.log(`… tauri build ${version} (ký bằng ${keyPath})`);
  // Windows: npx là file .cmd → cần shell; lệnh cố định, không chứa tham số người dùng nhập.
  const r = spawnSync('npx tauri build', { cwd: ROOT, env, stdio: 'inherit', shell: true });
  if (r.status !== 0) die('tauri build thất bại');
}

// ── 3. release/<version>/ ──
const bundleDir = join(ROOT, 'target/release/bundle/nsis');
const installer = `PiEm_${version}_x64-setup.exe`;
const sigPath = join(bundleDir, `${installer}.sig`);
if (!existsSync(join(bundleDir, installer)) || !existsSync(sigPath)) {
  die(`không thấy ${installer} + .sig trong ${bundleDir} (bundle.createUpdaterArtifacts phải bật)`);
}
const outDir = join(ROOT, 'release', version);
mkdirSync(outDir, { recursive: true });
copyFileSync(join(bundleDir, installer), join(outDir, installer));
copyFileSync(sigPath, join(outDir, `${installer}.sig`));
const notes = arg('notes') ?? '';
writeJson(join(outDir, 'latest.json'), {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    // GitHub đổi khoảng trắng trong tên tệp đính kèm thành dấu chấm; tên bộ cài không có khoảng trắng.
    'windows-x86_64': { signature: readFileSync(sigPath, 'utf8').trim(), url: `${baseUrl}/${encodeURIComponent(installer)}` },
  },
});
// Thông báo giấy phép đi kèm bản phát hành (repo piem-releases công khai chỉ chứa bản build + các tệp này).
const LEGAL_FILES = [
  ['assets/THIRD_PARTY_NOTICES.txt', 'THIRD_PARTY_NOTICES.txt'],
  ['LICENSE', 'LICENSE.txt'],
  ['legal/EULA.txt', 'EULA.txt'],
];
for (const [src, name] of LEGAL_FILES) {
  if (!existsSync(join(ROOT, src))) die(`thiếu ${src} (chạy node scripts/licenses.mjs)`);
  copyFileSync(join(ROOT, src), join(outDir, name));
}
console.log(`✔ ${join('release', version)}: ${installer}, ${installer}.sig, latest.json, ${LEGAL_FILES.map(([, n]) => n).join(', ')}`);

/**
 * Gắn tag v<version> lên HEAD của repo mã nguồn và đẩy lên origin: tag `v*` kích hoạt .github/workflows/macos.yml
 * (bản macOS), sau đó `node scripts/release-macos.mjs` đưa .dmg + gói cập nhật vào cùng Release.
 * Chỉ gắn khi HEAD đã commit đúng phiên bản (workflow build từ commit được tag, không thấy thay đổi chưa commit).
 */
function tagSource(tag) {
  const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  const manual = `commit rồi chạy: git tag -a ${tag} -m "PiEm ${version}" && git push origin ${tag}`;
  if (git('rev-parse', '-q', '--verify', `refs/tags/${tag}`).status !== 0) {
    const conf = git('show', 'HEAD:apps/desktop/src-tauri/tauri.conf.json');
    const committed = conf.status === 0 ? JSON.parse(conf.stdout).version : null;
    if (committed !== version) {
      console.warn(`⚠ HEAD đang ở phiên bản ${committed ?? '?'}, chưa có ${version} → chưa gắn tag (bản macOS chưa build). ${manual}`);
      return;
    }
    const t = git('tag', '-a', tag, '-m', `PiEm ${version}`);
    if (t.status !== 0) return console.warn(`⚠ không gắn được tag ${tag}: ${t.stderr.trim()}`);
  }
  const p = git('push', 'origin', tag);
  if (p.status !== 0) return console.warn(`⚠ không đẩy được tag ${tag}: ${p.stderr.trim()} — chạy: git push origin ${tag}`);
  console.log(`✔ đã đẩy tag ${tag} → workflow macOS đang build; xong thì chạy: node scripts/release-macos.mjs`);
}

// ── 4. GitHub Release ──
if (flag('publish')) {
  if (!repo) die('chưa cấu hình GitHub: node scripts/release.mjs setup-github');
  const notesFile = join(outDir, 'NOTES.md');
  writeFileSync(notesFile, notes || `PiEm ${version}`);
  const files = [installer, `${installer}.sig`, 'latest.json', ...LEGAL_FILES.map(([, n]) => n)].map((f) => join(outDir, f));
  // APK Android mới nhất (dãy phiên bản riêng, tauri.android.conf.json): app Android ≤ 0.7.5 chỉ đọc release "latest"
  // nên vẫn kèm ở đây để chúng lên được bản Android mới; app Android mới tìm theo tag android-v*.
  const androidConf = join(ROOT, 'apps/desktop/src-tauri/tauri.android.conf.json');
  const androidVersion = existsSync(androidConf) ? JSON.parse(readFileSync(androidConf, 'utf8')).version : null;
  const apk = androidVersion ? join(ROOT, 'release', 'android', `PiEm-android-${androidVersion}-arm64.apk`) : null;
  if (apk && existsSync(apk)) files.push(apk);
  const tag = `v${version}`;
  ensureInitialCommit(repo);
  const r = gh(['release', 'create', tag, ...files, '--repo', repo, '--title', `PiEm ${version}`, '--notes-file', notesFile, '--latest'], { stdio: 'inherit' });
  if (!r.ok) die(`không tạo được GitHub Release ${tag} (đã có tag này? dùng phiên bản mới)`);
  console.log(`✔ https://github.com/${repo}/releases/tag/${tag}`);
  tagSource(tag);
} else {
  console.log(repo ? '  Thêm --publish để tải lên GitHub Releases.' : `  Tải lên: bộ cài tại ${baseUrl}/, latest.json tại endpoint updater.`);
}
