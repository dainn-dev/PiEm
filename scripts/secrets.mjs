// Mật khẩu khoá ký (cập nhật desktop + APK Android), lưu mã hoá bằng Windows DPAPI trong ~/.tauri/*.pass:
// chỉ tài khoản Windows hiện tại trên máy này giải được. Không bao giờ ghi mật khẩu dạng chữ thường ra đĩa.
//
//   node scripts/secrets.mjs show      # hiện mật khẩu để chép vào trình quản lý mật khẩu (sao lưu)
//   node scripts/secrets.mjs paths     # đường dẫn các file khoá cần sao lưu
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KEY_DIR = join(homedir(), '.tauri');
export const SECRETS = {
  updater: { key: join(KEY_DIR, 'piem-updater.key'), pass: join(KEY_DIR, 'piem-updater.key.pass'), env: 'PIEM_SIGNING_KEY_PASSWORD' },
  android: { key: join(KEY_DIR, 'piem-android.jks'), pass: join(KEY_DIR, 'piem-android.jks.pass'), env: 'PIEM_ANDROID_KEYSTORE_PASSWORD' },
};

function ps(script, input) {
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { input, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`PowerShell lỗi: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

/** Mã hoá bằng DPAPI (người dùng hiện tại) rồi ghi file. Mật khẩu đi qua stdin, không lên dòng lệnh. */
export function saveSecret(path, secret) {
  const enc = ps('$s = [Console]::In.ReadToEnd().TrimEnd(); ConvertTo-SecureString $s -AsPlainText -Force | ConvertFrom-SecureString', secret);
  writeFileSync(path, enc + '\n');
}

/** Đọc mật khẩu: biến môi trường (CI) trước, rồi file DPAPI. */
export function loadSecret(which) {
  const s = SECRETS[which];
  if (process.env[s.env]) return process.env[s.env];
  if (!existsSync(s.pass)) return null;
  return ps(
    `$e = Get-Content -Raw '${s.pass.replace(/'/g, "''")}'; $ss = ConvertTo-SecureString $e.Trim(); ` +
      '[Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($ss))',
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  if (cmd === 'show') {
    for (const [name, s] of Object.entries(SECRETS)) console.log(`${name.padEnd(8)} ${loadSecret(name) ?? '(chưa có)'}`);
  } else if (cmd === 'paths') {
    for (const [name, s] of Object.entries(SECRETS)) console.log(`${name.padEnd(8)} ${s.key}${existsSync(s.key) ? '' : ' (chưa có)'}`);
    console.log(`         ${join(KEY_DIR, 'piem-updater.key.pub')} (khoá công khai, đã nằm trong tauri.conf.json)`);
  } else {
    console.log('cách dùng: node scripts/secrets.mjs show | paths');
  }
}
