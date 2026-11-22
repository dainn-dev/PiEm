// Đưa bản web (web/dist) lên máy chủ nhà chạy Docker: nginx + Cloudflare Tunnel (deploy/pi/).
//
//   PIEM_DEPLOY_SSH=user@host node scripts/deploy-web.mjs [--skip-build]
//
// Biến môi trường (không ghi địa chỉ máy chủ vào repo):
//   PIEM_DEPLOY_SSH   đích ssh, vd. "dainn@192.168.0.10" (bắt buộc)
//   PIEM_DEPLOY_KEY   khoá ssh riêng (tuỳ chọn)
//   PIEM_DEPLOY_DIR   thư mục trên máy chủ (mặc định piem-web, tính từ thư mục nhà)
//
// Các bước: build web (trừ khi --skip-build) → nén web/dist gửi qua ssh vào <dir>/html.new → chép compose.yml +
// nginx.conf → đổi html.new thành html → khởi động lại nginx (bind mount trỏ thư mục mới) → kiểm tra version.json.
// Lần đầu cần lập tunnel trên máy chủ: xem deploy/pi/README.md.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'web', 'dist');
const die = (msg) => {
  console.error(`✖ ${msg}`);
  process.exit(1);
};

const target = process.env.PIEM_DEPLOY_SSH;
if (!target) die('chưa đặt PIEM_DEPLOY_SSH (vd. user@host)');
const dir = process.env.PIEM_DEPLOY_DIR || 'piem-web';
if (!/^[\w./~-]+$/.test(dir)) die(`PIEM_DEPLOY_DIR không hợp lệ: ${dir}`);
const sshArgs = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15'];
if (process.env.PIEM_DEPLOY_KEY) sshArgs.push('-i', process.env.PIEM_DEPLOY_KEY);

/** Chạy lệnh trên máy chủ; `input`: dữ liệu đưa vào stdin. Lỗi → dừng. */
function remote(script, input) {
  const r = spawnSync('ssh', [...sshArgs, target, script], { input, encoding: input ? undefined : 'utf8', stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) die(`lệnh trên máy chủ lỗi (${r.status}): ${r.stderr?.toString().trim()}`);
  return r.stdout?.toString().trim() ?? '';
}

// Giấy phép: chặn GPL / AGPL / CC-BY-SA / NC / không rõ trong phần đóng gói, sinh lại THIRD_PARTY_NOTICES (xem scripts/licenses.mjs).
if (spawnSync(process.execPath, [join(ROOT, 'scripts/licenses.mjs'), '--check'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) {
  die('kiểm giấy phép thất bại (xem danh sách ở trên) — sửa rồi chạy lại');
}

if (!process.argv.includes('--skip-build')) {
  console.log('… build web');
  // Windows: npm là file .cmd → cần shell; lệnh cố định.
  if (spawnSync('npm run build', { cwd: ROOT, stdio: 'inherit', shell: true }).status !== 0) die('build web thất bại');
}
if (!existsSync(join(DIST, 'index.html'))) die('không thấy web/dist/index.html');
const version = JSON.parse(readFileSync(join(DIST, 'version.json'), 'utf8'));

console.log(`… gửi web/dist (${version.build}) tới ${target}:${dir}/html.new`);
remote(`set -e; mkdir -p ${dir}; rm -rf ${dir}/html.new; mkdir ${dir}/html.new`);
await new Promise((ok, fail) => {
  const tar = spawn('tar', ['-czf', '-', '-C', DIST, '.'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ssh = spawn('ssh', [...sshArgs, target, `tar -xzf - -C ${dir}/html.new`], { stdio: ['pipe', 'inherit', 'inherit'] });
  tar.stdout.pipe(ssh.stdin);
  let done = 0;
  const check = (name) => (code) => {
    if (code !== 0) fail(new Error(`${name} thoát với mã ${code}`));
    else if (++done === 2) ok();
  };
  tar.on('close', check('tar'));
  ssh.on('close', check('ssh'));
}).catch((e) => die(`gửi file lỗi: ${e.message}`));

for (const file of ['compose.yml', 'nginx.conf']) {
  remote(`cat > ${dir}/${file}`, readFileSync(join(ROOT, 'deploy', 'pi', file)));
}

const hasTunnel = remote(`[ -f ${dir}/cloudflared.yml ] && [ -f ${dir}/tunnel.json ] && echo yes || echo no`) === 'yes';
console.log('… đổi sang bản mới và khởi động lại nginx');
remote(
  [
    'set -e',
    `cd ${dir}`,
    'rm -rf html.old',
    '[ -d html ] && mv html html.old || true',
    'mv html.new html',
    // Bind mount giữ thư mục cũ → tạo lại container nginx để trỏ vào html mới.
    'docker compose up -d --force-recreate web',
    hasTunnel ? 'docker compose up -d tunnel' : 'true',
    'rm -rf html.old',
  ].join('\n'),
);
if (!hasTunnel) console.warn(`⚠ chưa có ${dir}/cloudflared.yml + tunnel.json: web chỉ chạy cục bộ (xem deploy/pi/README.md)`);

// nginx cần một chút để nhận kết nối sau khi tạo lại container.
const served = remote('for i in $(seq 1 20); do curl -sf http://127.0.0.1:8090/version.json && exit 0; sleep 0.5; done; exit 1');
if (JSON.parse(served).build !== version.build) die(`máy chủ đang phục vụ ${served}, không phải ${version.build}`);
console.log(`✔ máy chủ phục vụ PiEm web ${version.version} (${version.build})`);
