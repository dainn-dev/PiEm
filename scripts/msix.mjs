// Đóng gói bản desktop Windows thành MSIX để nộp lên Microsoft Store (Store ký gói → người cài không gặp SmartScreen).
//
//   node scripts/msix.mjs [--skip-build] [--register] [--unregister]
//
// Danh tính gói lấy ở Partner Center → app PiEm → Product management → Product identity (KHÔNG tự đặt):
//   PIEM_MSIX_NAME              Package/Identity/Name, vd. "12345Dainn.PiEm"
//   PIEM_MSIX_PUBLISHER         Package/Identity/Publisher, vd. "CN=1A2B3C4D-…"
//   PIEM_MSIX_PUBLISHER_NAME    Package/Properties/PublisherDisplayName, vd. "Dainn"
// Thiếu cả ba → dùng danh tính thử "PiEm.Dev" (chỉ để chạy thử trên máy, KHÔNG nộp được lên Store).
//
// Các bước: `tauri build --no-bundle` (exe nhúng sẵn web/dist) → target/msix/layout (exe, icon các cỡ,
// AppxManifest.xml, EULA + THIRD_PARTY_NOTICES) → makepri (resources.pri cho icon theo DPI) → makeappx pack →
// release/<version>/PiEm_<version>_x64.msix. Không ký: Store ký khi duyệt.
//
// --register: cài thử bản layout trên máy này (cần bật Developer Mode), --unregister: gỡ bản thử.
// Bản Store không tự cập nhật (src-tauri/src/update.rs nhận ra gói MSIX) — Store lo việc đó.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const flag = (name) => process.argv.includes(`--${name}`);
const die = (msg) => {
  console.error(`✖ ${msg}`);
  process.exit(1);
};
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.status !== 0) die(`${cmd} lỗi (mã ${r.status})`);
};
const ps = (script) => run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script]);

if (process.platform !== 'win32') die('chỉ chạy trên Windows (cần Windows SDK: makeappx, makepri)');

const DEV_NAME = 'PiEm.Dev';
const identity = {
  name: process.env.PIEM_MSIX_NAME || DEV_NAME,
  publisher: process.env.PIEM_MSIX_PUBLISHER || 'CN=PiEm Dev',
  publisherName: process.env.PIEM_MSIX_PUBLISHER_NAME || 'PiEm Dev',
};
const isDev = identity.name === DEV_NAME;

const LAYOUT = join(ROOT, 'target', 'msix', 'layout');

if (flag('unregister')) {
  ps(`Get-AppxPackage -Name '${identity.name}' | Remove-AppxPackage; 'đã gỡ ${identity.name}'`);
  process.exit(0);
}

// ── Windows SDK ──
function sdkTool(exe) {
  const base = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  if (!existsSync(base)) die('chưa cài Windows SDK (winget install Microsoft.WindowsSDK.10.0.26100)');
  const versions = readdirSync(base)
    .filter((d) => /^10\.0\.\d+\.\d+$/.test(d))
    .sort((a, b) => Number(b.split('.')[2]) - Number(a.split('.')[2]));
  for (const v of versions) {
    const p = join(base, v, 'x64', exe);
    if (existsSync(p)) return p;
  }
  die(`không thấy ${exe} trong Windows SDK`);
}

const conf = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8'));
const version = conf.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) die(`phiên bản ${version} không đúng dạng x.y.z`);
// Store bắt buộc số thứ tư = 0.
const msixVersion = `${version}.0`;

const XML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const xml = (s) => String(s).replace(/[&<>"']/g, (c) => XML_ESC[c]);
if (!/^[A-Za-z0-9.-]{3,50}$/.test(identity.name)) die(`PIEM_MSIX_NAME không hợp lệ: ${identity.name}`);
if (!/^CN=/.test(identity.publisher)) die('PIEM_MSIX_PUBLISHER phải bắt đầu bằng "CN=" (chép nguyên văn từ Partner Center)');

// ── 1. build exe (không bundle NSIS) ──
if (!flag('skip-build')) {
  if (spawnSync(process.execPath, [join(ROOT, 'scripts/licenses.mjs'), '--check'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) {
    die('kiểm giấy phép thất bại');
  }
  console.log(`… tauri build ${version} --no-bundle`);
  // npx là .cmd → cần shell; lệnh cố định.
  const r = spawnSync('npx tauri build --no-bundle', { cwd: ROOT, stdio: 'inherit', shell: true });
  if (r.status !== 0) die('tauri build thất bại');
}
const exe = join(ROOT, 'target', 'release', 'piem-desktop.exe');
if (!existsSync(exe)) die(`không thấy ${exe} (bỏ --skip-build để build)`);

// ── 2. layout ──
rmSync(join(ROOT, 'target', 'msix'), { recursive: true, force: true });
const assets = join(LAYOUT, 'Assets');
mkdirSync(assets, { recursive: true });
copyFileSync(exe, join(LAYOUT, 'PiEm.exe'));
copyFileSync(join(ROOT, 'legal', 'EULA.txt'), join(LAYOUT, 'EULA.txt'));
const notices = join(ROOT, 'assets', 'THIRD_PARTY_NOTICES.txt');
if (existsSync(notices)) copyFileSync(notices, join(LAYOUT, 'THIRD_PARTY_NOTICES.txt'));

// Icon: vẽ lại icon.png (512×512) ra các cỡ Windows cần. [tên, rộng, cao, tỉ lệ icon so với chiều cao]
const icon = join(ROOT, 'apps', 'desktop', 'src-tauri', 'icons', 'icon.png');
const scales = [100, 125, 150, 200, 400];
const images = [];
for (const s of scales) {
  const k = s / 100;
  images.push([`Square44x44Logo.scale-${s}.png`, 44 * k, 44 * k, 1]);
  images.push([`Square150x150Logo.scale-${s}.png`, 150 * k, 150 * k, 0.66]);
  images.push([`Wide310x150Logo.scale-${s}.png`, 310 * k, 150 * k, 0.66]);
  images.push([`StoreLogo.scale-${s}.png`, 50 * k, 50 * k, 1]);
}
// Taskbar / Start / Explorer chọn theo kích thước tuyệt đối; "altform-unplated" = không có nền màu nhấn.
for (const n of [16, 24, 32, 48, 256]) {
  images.push([`Square44x44Logo.targetsize-${n}.png`, n, n, 1]);
  images.push([`Square44x44Logo.targetsize-${n}_altform-unplated.png`, n, n, 1]);
}
const list = images.map(([f, w, h, r]) => `@('${f}',${Math.round(w)},${Math.round(h)},${r})`).join(',');
ps(`
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile('${icon}')
foreach ($it in @(${list})) {
  $w = [int]$it[1]; $h = [int]$it[2]; $side = [int][Math]::Round($h * [double]$it[3])
  $bmp = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.DrawImage($src, [int](($w - $side) / 2), [int](($h - $side) / 2), $side, $side)
  $bmp.Save((Join-Path '${assets}' $it[0]), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
$src.Dispose()
`);

const manifest = `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">
  <Identity Name="${xml(identity.name)}" Publisher="${xml(identity.publisher)}" Version="${msixVersion}" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>PiEm</DisplayName>
    <PublisherDisplayName>${xml(identity.publisherName)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <!-- Windows 10 1809+: có sẵn WebView2 Evergreen (Tauri cần) -->
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="vi-VN" />
    <Resource Language="en-US" />
  </Resources>
  <Applications>
    <Application Id="PiEm" Executable="PiEm.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="PiEm"
        Description="Học piano với đàn 3D, khoá học từng bước và chấm điểm theo thời gian thực"
        BackgroundColor="transparent"
        Square150x150Logo="Assets\\Square150x150Logo.png"
        Square44x44Logo="Assets\\Square44x44Logo.png">
        <uap:DefaultTile Wide310x150Logo="Assets\\Wide310x150Logo.png" />
      </uap:VisualElements>
    </Application>
  </Applications>
  <Capabilities>
    <Capability Name="internetClient" />
    <rescap:Capability Name="runFullTrust" />
    <!-- micro: chấm điểm khi chơi đàn thật không có MIDI -->
    <DeviceCapability Name="microphone" />
  </Capabilities>
</Package>
`;
writeFileSync(join(LAYOUT, 'AppxManifest.xml'), manifest);

// ── 3. resources.pri (để Windows chọn đúng icon theo DPI / kích thước) ──
const work = join(ROOT, 'target', 'msix');
const makepri = sdkTool('makepri.exe');
run(makepri, ['createconfig', '/cf', join(work, 'priconfig.xml'), '/dq', 'vi-VN_en-US', '/pv', '10.0.0', '/o'], { stdio: 'ignore' });
run(makepri, ['new', '/pr', LAYOUT, '/cf', join(work, 'priconfig.xml'), '/mn', join(LAYOUT, 'AppxManifest.xml'), '/of', join(LAYOUT, 'resources.pri'), '/o'], {
  stdio: ['ignore', 'ignore', 'inherit'],
});

if (flag('register')) {
  // Cài thẳng thư mục layout (Developer Mode), không cần ký. Gỡ bản thử cũ trước để không lẫn phiên bản.
  ps(`
Get-AppxPackage -Name '${identity.name}' | Remove-AppxPackage
Add-AppxPackage -Register '${join(LAYOUT, 'AppxManifest.xml')}'
'đã cài thử ${identity.name} ${msixVersion} — mở PiEm từ Start'
`);
}

// ── 4. đóng gói ──
const outDir = join(ROOT, 'release', version);
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `PiEm_${version}_x64.msix`);
run(sdkTool('makeappx.exe'), ['pack', '/d', LAYOUT, '/p', out, '/o'], { stdio: ['ignore', 'ignore', 'inherit'] });
console.log(`✔ ${out}`);
if (isDev) console.warn('⚠ gói dùng danh tính thử PiEm.Dev — đặt PIEM_MSIX_NAME / PIEM_MSIX_PUBLISHER / PIEM_MSIX_PUBLISHER_NAME từ Partner Center trước khi nộp Store');
