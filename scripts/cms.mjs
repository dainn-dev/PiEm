#!/usr/bin/env node
// Quản lý nội dung học (khoá học, bài học, bài hát): Strapi (cms/strapi — nơi biên tập viên / giáo viên soạn) ⇄ content/
// (ảnh chụp trong repo, xem diff được) → bản phát hành (mục lục + gói) → máy chủ PiEm.
//
//   node scripts/cms.mjs validate              kiểm tra content/ bằng code của app (bài hát đủ phách, hợp âm, kiểu đệm,
//                                              tầng Tutor, hoạt động trỏ đúng, id không trùng…) — lỗi → exit 1
//   node scripts/cms.mjs build                 validate + dựng bản phát hành:
//                                                web/src/content/bundled.json   mục lục + gói MIỄN PHÍ (đóng vào app)
//                                                release/content/release.json   đủ mọi gói (gửi máy chủ; không commit)
//   node scripts/cms.mjs publish               build + gửi lên máy chủ: PUT $PIEM_SERVER/api/content/publish
//                                              (Bearer $PIEM_CONTENT_TOKEN, cùng giá trị với biến của máy chủ)
//   node scripts/cms.mjs cms:setup             vai trò / quyền, nhãn tiếng Việt trên Strapi; in API token (chạy lại được)
//   node scripts/cms.mjs cms:seed              nạp content/ vào Strapi (ghi đè mục cùng mã) — dùng lần đầu / khôi phục
//   node scripts/cms.mjs cms:pull              kéo nội dung ĐÃ XUẤT BẢN từ Strapi về content/
//   node scripts/cms.mjs release               cms:pull + publish (quy trình phát hành thường ngày)
//
// Biến môi trường: STRAPI_URL (vd http://127.0.0.1:1337), STRAPI_TOKEN (API token full-access, cms:setup in ra),
// STRAPI_ADMIN_EMAIL / STRAPI_ADMIN_PASSWORD (chỉ cho cms:setup),
// PIEM_SERVER (mặc định http://127.0.0.1:8787), PIEM_CONTENT_TOKEN. Đọc thêm từ tệp .env.cms ở gốc repo nếu có.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONTENT = join(ROOT, 'content');
const BUNDLED = join(ROOT, 'web', 'src', 'content', 'bundled.json');
const RELEASE_DIR = join(ROOT, 'release', 'content');
const COURSE_ORDER = ['solo', 'accomp'];

loadEnvFile(join(ROOT, '.env.cms'));
// Code của app chạm localStorage (Node 22+ báo ExperimentalWarning) — không liên quan, bỏ qua.
process.removeAllListeners('warning');
process.on('warning', (w) => w.name !== 'ExperimentalWarning' && console.warn(w.message));

function loadEnvFile(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const die = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};

// ---------------------------------------------------------------- code của app (TypeScript → ESM tạm)

let engine = null;
async function app() {
  if (engine) return engine;
  const dir = join(tmpdir(), `piem-cms-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  const out = join(dir, 'content.mjs');
  const cli = join(ROOT, 'node_modules', 'rolldown', 'bin', 'cli.mjs');
  const r = spawnSync(process.execPath, [cli, join(ROOT, 'web', 'src', 'content', 'node.ts'), '--file', out, '--platform', 'node', '--format', 'esm'], {
    encoding: 'utf8',
  });
  if (r.status !== 0 || !existsSync(out)) die(`không đóng gói được code kiểm tra:\n${r.stdout}\n${r.stderr}`);
  // i18n đọc localStorage / navigator khi nạp — Node không có, nhưng đã bọc try/catch.
  engine = await import(pathToFileURL(out).href);
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  return engine;
}

// ---------------------------------------------------------------- content/

const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

function readSource() {
  const cdir = join(CONTENT, 'courses');
  const sdir = join(CONTENT, 'songs');
  const campDir = join(CONTENT, 'campaigns');
  const courses = readdirSync(cdir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(join(cdir, f)))
    .sort((a, b) => COURSE_ORDER.indexOf(a.id) - COURSE_ORDER.indexOf(b.id));
  const songs = readdirSync(sdir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(join(sdir, f)));
  // Không có thư mục campaigns/ → undefined: bản phát hành không kèm chiến dịch, máy chủ giữ nguyên.
  const campaigns = existsSync(campDir)
    ? readdirSync(campDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => readJson(join(campDir, f)))
    : undefined;
  return { courses, songs, campaigns };
}

/** Sắp xếp khoá của mọi object (mảng giữ nguyên thứ tự) để PostgreSQL jsonb / CMS không tạo diff chỉ vì thứ tự key. */
function stableObject(v) {
  if (Array.isArray(v)) return v.map(stableObject);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .filter((k) => v[k] !== undefined)
        .map((k) => [k, stableObject(v[k])]),
    );
  return v;
}

const pretty = (v) => JSON.stringify(stableObject(v), null, 2) + '\n';

function writeSource(src) {
  const cdir = join(CONTENT, 'courses');
  const sdir = join(CONTENT, 'songs');
  const campDir = join(CONTENT, 'campaigns');
  rmSync(cdir, { recursive: true, force: true });
  rmSync(sdir, { recursive: true, force: true });
  rmSync(campDir, { recursive: true, force: true });
  mkdirSync(cdir, { recursive: true });
  mkdirSync(sdir, { recursive: true });
  mkdirSync(campDir, { recursive: true });
  for (const c of src.courses) writeFileSync(join(cdir, `${c.id}.json`), pretty(c));
  for (const s of src.songs) writeFileSync(join(sdir, `${s.id}.json`), pretty(s));
  if (src.campaigns) {
    for (const cmp of src.campaigns) writeFileSync(join(campDir, `${cmp.id}.json`), pretty(cmp));
  }
}

async function validate(src = readSource()) {
  const { validateSource } = await app();
  const issues = validateSource(src);
  const errors = issues.filter((i) => i.level === 'error');
  for (const i of issues) console.log(`${i.level === 'error' ? '✗' : '!'} ${i.where}: ${i.message}`);
  const lessons = src.courses.reduce((n, c) => n + c.units.reduce((m, u) => m + u.lessons.length, 0), 0);
  console.log(`${errors.length ? '✗' : '✓'} ${src.courses.length} khoá, ${lessons} bài học, ${src.songs.length} bài hát — ${errors.length} lỗi, ${issues.length - errors.length} cảnh báo`);
  if (errors.length) process.exit(1);
  return src;
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

async function build({ quiet = false } = {}) {
  const src = await validate();
  const { buildRelease, freeBundle, stableJson } = await app();
  // `built` giữ nguyên nếu nội dung không đổi → bundled.json tất định, không tạo diff thừa.
  let built = new Date().toISOString();
  if (existsSync(BUNDLED)) {
    const prev = readJson(BUNDLED).catalog;
    const again = buildRelease(src, sha256, prev?.built ?? built);
    if (prev?.version === again.catalog.version) built = prev.built;
  }
  const rel = buildRelease(src, sha256, built);
  mkdirSync(RELEASE_DIR, { recursive: true });
  writeFileSync(join(RELEASE_DIR, 'release.json'), JSON.stringify(rel));
  const free = freeBundle(rel);
  writeFileSync(BUNDLED, stableJson(free) + '\n');
  const pro = rel.catalog.packs.filter((p) => p.pro);
  if (!quiet)
    console.log(
      `✓ bản ${rel.catalog.version}: ${rel.catalog.packs.length} gói (${pro.length} Pro, không đóng vào app) · bundled.json ${(Buffer.byteLength(stableJson(free)) / 1024).toFixed(0)} KB`,
    );
  return rel;
}

/** `promoCodes` / `prices`: chỉ có khi vừa kéo từ Strapi (release) — không nằm trong content/ nên `publish` thường
 *  không gửi, máy chủ giữ nguyên. Danh sách mã gửi lên là đầy đủ: mã nào không còn thì máy chủ tắt. */
async function publish(promoCodes, prices) {
  const src = readSource();
  const rel = await build();
  if (src.campaigns) rel.campaigns = src.campaigns;
  if (promoCodes) rel.promoCodes = promoCodes;
  if (prices) rel.prices = prices;
  const server = (process.env.PIEM_SERVER ?? 'http://127.0.0.1:8787').replace(/\/+$/, '');
  const token = process.env.PIEM_CONTENT_TOKEN;
  if (!token) die('thiếu PIEM_CONTENT_TOKEN');
  const res = await fetch(`${server}/api/content/publish`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(rel),
  }).catch((e) => die(`không gọi được ${server}: ${e.message}`));
  const body = await res.json().catch(() => ({}));
  if (!res.ok) die(`máy chủ từ chối (${res.status}): ${body.error ?? ''}`);
  console.log(
    `✓ đã phát hành bản ${body.version} lên ${server} (${body.packs} gói, ${body.campaigns ?? '—'} chiến dịch, ${body.promoCodes ?? '—'} mã khuyến mãi${body.prices ? ', bảng giá' : ''})`,
  );
}

// ---------------------------------------------------------------- CMS (Strapi)

const { setup: cmsSetup, seed: cmsSeed, pull: cmsPull } = await import(pathToFileURL(join(ROOT, 'scripts', 'cms-strapi.mjs')).href);

const cmd = process.argv[2];
switch (cmd) {
  case 'validate':
    await validate();
    break;
  case 'build':
    await build();
    break;
  case 'publish':
    await publish();
    break;
  case 'cms:setup':
    await cmsSetup();
    break;
  case 'cms:seed':
    await cmsSeed(readSource());
    break;
  case 'cms:pull': {
    const src = await cmsPull();
    await validate(src);
    writeSource(src);
    console.log('✓ đã ghi content/');
    break;
  }
  case 'release': {
    const src = await cmsPull();
    await validate(src);
    writeSource(src);
    await publish(src.promoCodes, src.prices);
    break;
  }
  default:
    console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 20).join('\n'));
    process.exit(cmd ? 1 : 0);
}
