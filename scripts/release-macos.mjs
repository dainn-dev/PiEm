// Đưa bản macOS (build trên GitHub Actions, .github/workflows/macos.yml) vào GitHub Release của phiên bản hiện tại.
//
//   node scripts/release-macos.mjs [--run <id>] [--no-upload]
//
// 1. Tải artifact "piem-macos" của lần chạy workflow (mặc định: lần thành công gần nhất trên commit HEAD).
// 2. Ký gói cập nhật PiEm_<v>_universal.app.tar.gz bằng khoá trên máy này (~/.tauri/piem-updater.key, mật khẩu DPAPI),
//    gắn số phiên bản vào chữ ký (requireSignedVersion).
// 3. Thêm darwin-aarch64 + darwin-x86_64 vào release/<v>/latest.json (giữ nguyên Windows).
// 4. Tải .dmg, .app.tar.gz, .sig và latest.json mới lên Release v<v> (repo trong release.config.json).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSecret, SECRETS } from './secrets.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const die = (msg) => {
  console.error(`✖ ${msg}`);
  process.exit(1);
};
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

const version = readJson(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json')).version;
const repo = readJson(join(ROOT, 'release.config.json')).github;
if (!repo) die('chưa cấu hình GitHub (node scripts/release.mjs setup-github)');

function ghPath() {
  for (const c of ['gh', 'C:/Program Files/GitHub CLI/gh.exe']) if (spawnSync(c, ['--version']).status === 0) return c;
  die('chưa cài GitHub CLI');
}
const GH = ghPath();
const gh = (args, opts = {}) => {
  const r = spawnSync(GH, args, { cwd: ROOT, encoding: 'utf8', ...opts });
  if (r.status !== 0) die(`gh ${args.slice(0, 2).join(' ')}: ${(r.stderr ?? '').trim()}`);
  return (r.stdout ?? '').trim();
};

// ── 0. giấy phép ──
// Giấy phép: chặn GPL / AGPL / CC-BY-SA / NC / không rõ trong phần đóng gói, sinh lại THIRD_PARTY_NOTICES (xem scripts/licenses.mjs).
if (spawnSync(process.execPath, [join(ROOT, 'scripts/licenses.mjs'), '--check'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) {
  die('kiểm giấy phép thất bại (xem danh sách ở trên) — sửa rồi chạy lại');
}

// ── 1. artifact ──
let runId = arg('run');
if (!runId) {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  const runs = JSON.parse(gh(['run', 'list', '--workflow', 'macos.yml', '--commit', head, '--status', 'success', '--json', 'databaseId', '--limit', '1']));
  if (!runs.length) die(`chưa có lần chạy macOS thành công trên ${head.slice(0, 7)} — chạy: gh workflow run macos.yml`);
  runId = String(runs[0].databaseId);
}
const outDir = join(ROOT, 'release', version, 'macos');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
console.log(`… tải artifact piem-macos (run ${runId})`);
gh(['run', 'download', runId, '--name', 'piem-macos', '--dir', outDir]);
const tarball = `PiEm_${version}_universal.app.tar.gz`;
const dmg = `PiEm_${version}_universal.dmg`;
for (const f of [tarball, dmg]) if (!existsSync(join(outDir, f))) die(`artifact thiếu ${f} (có: ${readdirSync(outDir).join(', ')})`);

// ── 2. ký ──
const keyPath = process.env.PIEM_SIGNING_KEY ?? SECRETS.updater.key;
if (!existsSync(keyPath)) die(`không thấy khoá ký ${keyPath}`);
console.log(`… ký ${tarball} (phiên bản ${version})`);
const sign = spawnSync(`npx tauri signer sign --app-version ${version} "${join(outDir, tarball)}"`, {
  cwd: ROOT,
  shell: true, // npx là .cmd trên Windows; lệnh cố định
  encoding: 'utf8',
  env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PATH: keyPath, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: loadSecret('updater') ?? '' },
});
const sigPath = join(outDir, `${tarball}.sig`);
if (sign.status !== 0 || !existsSync(sigPath)) die(`ký thất bại: ${sign.stderr || sign.stdout}`);
const signature = readFileSync(sigPath, 'utf8').trim();

// ── 3. latest.json ──
const latestPath = join(ROOT, 'release', version, 'latest.json');
if (!existsSync(latestPath)) die(`không thấy ${latestPath} (phát hành Windows trước: node scripts/release.mjs --publish)`);
const latest = readJson(latestPath);
if (latest.version !== version) die(`latest.json là ${latest.version}, không phải ${version}`);
const url = `https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(tarball)}`;
// Một gói universal cho cả hai kiến trúc.
latest.platforms['darwin-aarch64'] = { signature, url };
latest.platforms['darwin-x86_64'] = { signature, url };
writeFileSync(latestPath, JSON.stringify(latest, null, 2) + '\n');
console.log(`✔ latest.json: ${Object.keys(latest.platforms).join(', ')}`);

// ── 4. tải lên ──
if (process.argv.includes('--no-upload')) {
  console.log(`  bỏ qua tải lên (--no-upload); file ở ${outDir}`);
  process.exit(0);
}
gh(['release', 'upload', `v${version}`, join(outDir, dmg), join(outDir, tarball), sigPath, latestPath, '--clobber', '--repo', repo], {
  stdio: ['ignore', 'inherit', 'pipe'],
});
console.log(`✔ https://github.com/${repo}/releases/tag/v${version}: ${dmg}, ${tarball} (+ .sig), latest.json`);
