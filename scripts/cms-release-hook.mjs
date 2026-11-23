#!/usr/bin/env node
// Dịch vụ "Phát hành" cho CMS: Strapi gọi webhook khi biên tập viên bấm Xuất bản / Gỡ xuất bản (cms:setup đăng ký
// webhook) → chờ yên 20 giây (gom nhiều lần bấm liền nhau) → chạy `node scripts/cms.mjs release`: kéo nội dung đã xuất
// bản, kiểm tra bằng code của app, dựng bản phát hành, gửi lên piem-server. Lỗi kiểm tra → không gửi gì (như chạy tay).
//
// Chỉ đẩy lên máy chủ: content/ trong container là bản tạm, không commit về git — repo vẫn cập nhật bằng `cms:pull` tay.
//
//   POST /hook     header x-piem-hook: <CMS_RELEASE_HOOK_SECRET>   thân = payload webhook của Strapi
//   POST /release  (cùng header)                                     phát hành ngay, không chờ
//   GET  /status   (cùng header)                                     lần chạy gần nhất: { running, pending, last: { at, ok, ms, log } }
//
// Biến môi trường: CMS_RELEASE_HOOK_SECRET (bắt buộc, ≥ 16 ký tự), PORT (mặc định 8790), CMS_RELEASE_DEBOUNCE_MS
// (mặc định 20000), cùng các biến của cms.mjs: STRAPI_URL, STRAPI_TOKEN, PIEM_SERVER, PIEM_CONTENT_TOKEN.
import { spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = process.env.CMS_RELEASE_HOOK_SECRET ?? '';
const PORT = Number(process.env.PORT ?? 8790);
const DEBOUNCE_MS = Number(process.env.CMS_RELEASE_DEBOUNCE_MS ?? 20_000);
/** Model của Strapi kích hoạt phát hành: nội dung học, chiến dịch, mã khuyến mãi, bảng giá. */
const MODELS = new Set(['course', 'unit', 'lesson', 'song', 'campaign', 'promo-code', 'pricing']);
const EVENTS = new Set(['entry.publish', 'entry.unpublish', 'entry.delete']);

if (SECRET.length < 16) {
  console.error('✗ cần CMS_RELEASE_HOOK_SECRET (≥ 16 ký tự ngẫu nhiên, vd `openssl rand -hex 24`)');
  process.exit(1);
}

let timer = null;
let running = false;
let pending = false;
let last = null;

function authorized(req) {
  const got = Buffer.from(String(req.headers['x-piem-hook'] ?? ''));
  const want = Buffer.from(SECRET);
  return got.length === want.length && timingSafeEqual(got, want);
}

function schedule(delay = DEBOUNCE_MS) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    run();
  }, delay);
}

function run() {
  if (running) {
    // Đang phát hành → chạy thêm một lượt khi xong (lấy nội dung mới nhất).
    pending = true;
    return;
  }
  running = true;
  pending = false;
  const started = Date.now();
  const chunks = [];
  console.log(`[release] bắt đầu ${new Date(started).toISOString()}`);
  const child = spawn(process.execPath, [join(ROOT, 'scripts', 'cms.mjs'), 'release'], { cwd: ROOT, env: process.env });
  const keep = (d) => {
    process.stdout.write(d);
    chunks.push(String(d));
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  child.on('close', (code) => {
    const log = chunks.join('').split('\n').slice(-40).join('\n');
    last = { at: started, ok: code === 0, ms: Date.now() - started, log };
    console.log(`[release] ${code === 0 ? 'xong' : `LỖI (exit ${code})`} sau ${last.ms} ms`);
    running = false;
    if (pending) run();
  });
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });
  if (!authorized(req)) return send(res, 401, { error: 'sai hoặc thiếu x-piem-hook' });
  if (req.method === 'GET' && url.pathname === '/status') return send(res, 200, { running, pending: pending || !!timer, last });
  if (req.method !== 'POST' || (url.pathname !== '/hook' && url.pathname !== '/release')) return send(res, 404, { error: 'không có' });
  let size = 0;
  const body = [];
  req.on('data', (d) => {
    size += d.length;
    if (size <= 1_000_000) body.push(d);
  });
  req.on('end', () => {
    if (url.pathname === '/release') {
      schedule(0);
      return send(res, 202, { scheduled: true });
    }
    let payload = null;
    try {
      payload = JSON.parse(Buffer.concat(body).toString('utf8'));
    } catch {
      return send(res, 400, { error: 'thân không phải JSON' });
    }
    const model = String(payload?.model ?? '');
    const event = String(payload?.event ?? '');
    if (!EVENTS.has(event) || !MODELS.has(model)) return send(res, 200, { ignored: true });
    console.log(`[hook] ${event} ${model} → phát hành sau ${DEBOUNCE_MS / 1000} s`);
    schedule();
    send(res, 202, { scheduled: true });
  });
});

server.listen(PORT, () => console.log(`cms-release-hook nghe cổng ${PORT}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
