#!/usr/bin/env node
// Tải bộ mẫu Salamander Grand Piano (mp3, CC-BY 3.0, Alexander Holm) về assets/samples/salamander/
// để PiEm chạy offline. Không cần thư viện ngoài; file đã có thì bỏ qua.
//
//   node scripts/fetch-samples.mjs          # tải các file còn thiếu
//   node scripts/fetch-samples.mjs --force  # tải lại tất cả

import { mkdir, stat, writeFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE = 'https://tonejs.github.io/audio/salamander/';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'assets', 'samples', 'salamander');
const force = process.argv.includes('--force');

// Cùng danh sách với salamanderUrls() trong web/src/audio/PianoSampler.ts:
// A0, C1..A7 theo bước C / D# / F# / A, C8.
function sampleFiles() {
  const files = ['A0.mp3'];
  for (let octave = 1; octave <= 7; octave++) {
    for (const name of ['C', 'Ds', 'Fs', 'A']) files.push(`${name}${octave}.mp3`);
  }
  files.push('C8.mp3');
  return files;
}

async function exists(path) {
  try {
    return (await stat(path)).size > 0;
  } catch {
    return false;
  }
}

async function download(file) {
  const dest = join(outDir, file);
  if (!force && (await exists(dest))) return { file, skipped: true, bytes: (await stat(dest)).size };
  const res = await fetch(SOURCE + file);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  // Kiểm tra sơ bộ là mp3 (ID3 tag hoặc frame sync) để không lưu nhầm trang lỗi HTML.
  const isMp3 = buf.subarray(0, 3).toString('latin1') === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
  if (!isMp3) throw new Error(`${file}: không phải mp3`);
  await writeFile(dest + '.part', buf);
  await rename(dest + '.part', dest);
  return { file, skipped: false, bytes: buf.length };
}

await mkdir(outDir, { recursive: true });
const files = sampleFiles();
let total = 0;
let fetched = 0;
let failed = 0;
// Tải song song theo nhóm nhỏ cho nhanh mà không dồn quá nhiều request.
for (let i = 0; i < files.length; i += 6) {
  const results = await Promise.allSettled(files.slice(i, i + 6).map(download));
  for (const r of results) {
    if (r.status === 'rejected') {
      failed++;
      console.error(`  lỗi  ${r.reason.message}`);
      continue;
    }
    total += r.value.bytes;
    if (!r.value.skipped) fetched++;
    console.log(`  ${r.value.skipped ? 'có sẵn' : 'đã tải'}  ${r.value.file}  ${(r.value.bytes / 1024).toFixed(0)} KB`);
  }
}
console.log(
  `${files.length - failed}/${files.length} file, ${(total / 1024 / 1024).toFixed(2)} MB (tải mới ${fetched}) → ${outDir}`,
);
if (failed) process.exit(1);
