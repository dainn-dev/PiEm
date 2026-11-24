#!/usr/bin/env node
// Quay video demo PiEm cho mạng xã hội (TikTok / Reels / Shorts / YouTube) — cảnh quay tự động, có tiếng đàn.
//
//   node scripts/record-demo.mjs --list
//   node scripts/record-demo.mjs --scene demo-song                       # dọc 1080×1920, 20 s → marketing/videos/
//   node scripts/record-demo.mjs --scene wait-mode --landscape --seconds 30 --lang en
//   node scripts/record-demo.mjs --all
//
// Cách làm: chạy Vite dev (nếu chưa chạy ở --url), mở Edge CÓ CỬA SỔ (trình duyệt không cửa sổ không chạy đồng hồ âm
// thanh nên bài không phát) với hồ sơ tạm, điều khiển app qua CDP + hook dev `window.__piem`, quay chính tab bằng
// getDisplayMedia (preferCurrentTab, tự chấp nhận nhờ --auto-accept-this-tab-capture) + MediaRecorder → .mp4 (H.264/AAC)
// nếu Edge hỗ trợ, không thì .webm. Không cần ffmpeg. Để cửa sổ Edge yên trong lúc quay (đừng thu nhỏ — tab bị ẩn thì
// ngừng vẽ).
//
// Video ra không có lời / chữ: thêm phụ đề, giọng đọc, nhạc nền theo kịch bản trong marketing/video-scripts.md (CapCut…).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ------------------------------------------------------------------------------------------------- cảnh quay
// Mỗi cảnh: `setup` chạy trong trang (chuỗi JS, có `P` = window.__piem, `sleep`) trước khi quay; `run` chạy trong lúc
// quay. Đều có user gesture (CDP userGesture) nên được phát tiếng.
const SCENES = {
  'demo-song': {
    about: 'Đàn 3D tự phát bài mẫu (Ode to Joy, hai tay) với nốt rơi và bàn tay ảo',
    seconds: 20,
    setup: `P.library.actions.freePlay(); await sleep(800); P.loadDemo(); await waitSong(); P.hands.setVisible(true);
            P.practice.setMode('listen'); P.rig.setMode('song'); await sleep(1500);`,
    run: `P.player.play();`,
  },
  'slow-practice': {
    about: 'Cùng bài ở 60 % tốc độ, chỉ tay phải kêu — cảnh "tập chậm từng tay"',
    seconds: 20,
    setup: `P.library.actions.freePlay(); await sleep(800); P.loadDemo(); await waitSong(); P.hands.setVisible(true);
            P.practice.setMode('listen'); P.rig.setMode('follow'); P.player.setRate(0.6);
            P.player.setHandMuted('L', true); await sleep(1500);`,
    run: `P.player.play();`,
  },
  'wait-mode': {
    about: 'Chế độ Chờ phím: bài dừng tới khi bấm đúng; giả lập người chơi bấm đúng (như đàn MIDI) — có lúc ngập ngừng',
    seconds: 25,
    setup: `P.library.actions.freePlay(); await sleep(800); P.loadDemo(); await waitSong(); P.hands.setVisible(true);
            P.practice.setMode('wait'); P.rig.setMode('follow'); await sleep(1500);`,
    // Bấm từng nhóm nốt cùng lúc theo bài, nhịp chậm hơn bài một chút và thỉnh thoảng ngập ngừng để thấy bài chờ.
    run: `P.player.play();
          const notes = P.song.notes.filter((n) => n.hand === 'R');
          const groups = [];
          for (const n of notes) {
            const g = groups[groups.length - 1];
            if (g && Math.abs(g.start - n.start) < 0.03) g.midis.push(n.midi);
            else groups.push({ start: n.start, end: n.end, midis: [n.midi] });
          }
          (async () => {
            await sleep(900);
            for (let i = 0; i < groups.length && window.__rec?.active; i++) {
              const g = groups[i];
              for (const m of g.midis) P.midiInject(m, true, 0.75);
              await sleep(Math.max(180, (g.end - g.start) * 900));
              for (const m of g.midis) P.midiInject(m, false);
              const gap = i + 1 < groups.length ? (groups[i + 1].start - g.end) * 1000 : 0;
              await sleep(Math.max(60, gap) + (i % 7 === 6 ? 900 : 0));
            }
          })();`,
  },
  'free-play': {
    about: 'Màn đàn tự do: chơi "Twinkle Twinkle" bằng phím ảo (phím sáng, tiếng đàn Salamander)',
    seconds: 15,
    setup: `P.library.actions.freePlay(); await sleep(800); P.hands.setVisible(false); P.rig.setMode('follow'); await sleep(1500);`,
    run: `const tune = [60,60,67,67,69,69,67,0,65,65,64,64,62,62,60,0,67,67,65,65,64,64,62,0,67,67,65,65,64,64,62,0,60,60,67,67,69,69,67,0,65,65,64,64,62,62,60];
          (async () => {
            for (const m of tune) {
              if (!window.__rec?.active) break;
              if (m) { P.noteOn(m, 0.75); P.noteOn(m - 12 * (m < 64 ? 1 : 0) - 12, 0.35); }
              await sleep(380);
              if (m) { P.noteOff(m); P.noteOff(m - 12 * (m < 64 ? 1 : 0) - 12); }
              await sleep(20);
            }
          })();`,
  },
  library: {
    about: 'Lướt thư viện: Khoá học → Bài hát → Tutor (giới thiệu nội dung học)',
    seconds: 14,
    setup: `P.library.open(); P.library.route({ tab: 'courses' }); await sleep(1500);`,
    run: `(async () => {
            for (const tab of ['courses', 'songs', 'tutor']) {
              P.library.route({ tab }); await sleep(2600);
              const sc = document.querySelector('.lib-main, .lib-content, main') ?? document.scrollingElement;
              sc?.scrollBy?.({ top: 500, behavior: 'smooth' }); await sleep(1800);
              sc?.scrollTo?.({ top: 0, behavior: 'smooth' }); await sleep(300);
            }
          })();`,
  },
};

// ------------------------------------------------------------------------------------------------- tham số
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};

if (flag('list') || flag('help') || (!flag('all') && !opt('scene'))) {
  console.log('Cảnh quay (--scene <tên> hoặc --all):');
  for (const [k, s] of Object.entries(SCENES)) console.log(`  ${k.padEnd(14)} ${s.seconds}s  ${s.about}`);
  console.log('\nTuỳ chọn: --landscape (1920×1080, mặc định dọc 1080×1920) --seconds N --lang vi|en --out <thư mục>');
  console.log('          --url http://localhost:5173 (dev server đang chạy; không có thì script tự chạy Vite)');
  process.exit(0);
}

const landscape = flag('landscape');
const [W, H] = landscape ? [1920, 1080] : [1080, 1920];
const SCALE = 2; // viewport CSS = W/2 × H/2, vẽ ở tỉ lệ 2 → khung hình W × H
const lang = opt('lang', 'vi');
const outDir = resolve(ROOT, opt('out', 'marketing/videos'));
const baseUrl = opt('url', 'http://localhost:5173');
const port = 9333 + Math.floor(Math.random() * 500);
const scenes = flag('all') ? Object.keys(SCENES) : [opt('scene')];
for (const s of scenes) if (!SCENES[s]) throw new Error(`Không có cảnh "${s}" (--list để xem)`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------------- dev server
async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

let vite = null;
async function ensureServer() {
  if (await reachable(baseUrl)) return;
  if (!existsSync(join(ROOT, 'web/src/wasm/piano_core_bg.wasm'))) throw new Error('Chưa build WASM: chạy `npm run wasm --prefix web` một lần');
  const u = new URL(baseUrl);
  console.log(`Chạy Vite dev ở ${baseUrl} …`);
  // Gọi thẳng vite.js (không qua npx) để PID là chính tiến trình Vite → tắt được gọn.
  const viteJs = ['web/node_modules/vite/bin/vite.js', 'node_modules/vite/bin/vite.js'].map((p) => join(ROOT, p)).find(existsSync);
  if (!viteJs) throw new Error('Không thấy Vite: chạy `npm install`');
  vite = spawn(process.execPath, [viteJs, '--port', u.port || '5173', '--strictPort'], {
    cwd: join(ROOT, 'web'),
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    if (await reachable(baseUrl)) return;
    await sleep(500);
  }
  throw new Error('Vite không chạy được');
}

// ------------------------------------------------------------------------------------------------- Edge + CDP
function edgePath() {
  const c = [
    process.env.PIEM_EDGE,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/microsoft-edge',
  ].filter(Boolean);
  const p = c.find((x) => existsSync(x));
  if (!p) throw new Error('Không thấy Edge / Chrome (đặt PIEM_EDGE=<đường dẫn>)');
  return p;
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
      }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });
    return new Cdp(ws);
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  /** Chạy JS trong trang (có user gesture, chờ Promise), trả về giá trị. */
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
}

const PRELUDE = `const P = window.__piem; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitSong = async () => { for (let i = 0; i < 100 && !window.__piem.song; i++) await sleep(100); await sleep(400); };`;

const START_RECORDING = `(async () => {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 30, width: ${W}, height: ${H} },
    audio: { suppressLocalAudioPlayback: false },
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
    systemAudio: 'exclude',
  });
  const types = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
  const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12_000_000, audioBitsPerSecond: 192_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(1000);
  window.__rec = { active: true, rec, stream, chunks, mimeType };
  return { mimeType, audio: stream.getAudioTracks().length };
})()`;

const STOP_RECORDING = `(async () => {
  const r = window.__rec;
  r.active = false;
  await new Promise((res) => { r.rec.onstop = res; r.rec.stop(); });
  r.stream.getTracks().forEach((t) => t.stop());
  const blob = new Blob(r.chunks, { type: r.mimeType });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
})()`;

async function recordScene(cdp, name) {
  const s = SCENES[name];
  const seconds = Number(opt('seconds', s.seconds));
  const url = `${baseUrl}/?app`;
  await cdp.send('Page.navigate', { url });
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    const ok = await cdp.eval(`!!(window.__piem && window.__piem.library && window.__piem.player)`).catch(() => false);
    if (ok) break;
    if (i === 119) throw new Error('App không sẵn sàng (window.__piem) — dev server có đúng là bản web/ không?');
  }
  await sleep(2500); // âm mẫu, mô hình 3D
  await cdp.eval(`(async () => { ${PRELUDE} ${s.setup} })()`);
  // Khung dọc: app nhắc xoay ngang ở màn đàn → bấm "Tiếp tục xem" (video dọc vẫn cần đàn ở giữa khung).
  await cdp.eval(`(async () => { ${PRELUDE} await sleep(300); document.querySelector('.rotate-prompt-overlay button')?.click(); await sleep(500); })()`);
  const info = await cdp.eval(START_RECORDING);
  console.log(`● ${name}: quay ${seconds}s (${info.mimeType}${info.audio ? ', có tiếng' : ', KHÔNG có tiếng'})`);
  await sleep(600);
  await cdp.eval(`(async () => { ${PRELUDE} ${s.run} })()`);
  // Ảnh bìa (thumbnail) ở 1/3 và 2/3 thời lượng — dùng làm ảnh bài đăng / kiểm tra nhanh cảnh quay.
  const base = join(outDir, `${name}-${landscape ? '16x9' : '9x16'}-${lang}`);
  mkdirSync(outDir, { recursive: true });
  const third = (seconds * 1000) / 3;
  for (const k of [1, 2]) {
    await sleep(third);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
    writeFileSync(`${base}-thumb${k}.jpg`, Buffer.from(shot.data, 'base64'));
  }
  await sleep(third);
  const b64 = await cdp.eval(STOP_RECORDING);
  await cdp.eval(`(() => { try { window.__piem.player.pause(); } catch {} })()`);
  const ext = info.mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
  const file = `${base}.${ext}`;
  writeFileSync(file, Buffer.from(b64, 'base64'));
  console.log(`  → ${file} (${(Buffer.byteLength(b64, 'base64') / 1_048_576).toFixed(1)} MB)`);
}

async function main() {
  await ensureServer();
  const profile = mkdtempSync(join(tmpdir(), 'piem-rec-'));
  const edge = spawn(
    edgePath(),
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      '--auto-accept-this-tab-capture',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      `--window-size=${W / SCALE + 40},${H / SCALE + 160}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  try {
    let target;
    for (let i = 0; i < 40 && !target; i++) {
      await sleep(300);
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        target = list.find((t) => t.type === 'page');
      } catch {
        // Edge chưa mở cổng
      }
    }
    if (!target) throw new Error('Không kết nối được Edge qua CDP');
    const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: W / SCALE,
      height: H / SCALE,
      deviceScaleFactor: SCALE,
      mobile: !landscape,
    });
    // Ngôn ngữ + bàn tay ảo bật sẵn; trang trống cùng origin để ghi localStorage trước khi app chạy.
    await cdp.send('Page.navigate', { url: `${baseUrl}/version.json` });
    await sleep(800);
    await cdp.eval(`localStorage.setItem('piem.lang', ${JSON.stringify(lang)}); localStorage.setItem('piem.hands', '1'); true`);
    for (const name of scenes) await recordScene(cdp, name);
    await cdp.send('Browser.close').catch(() => {});
  } finally {
    edge.kill();
    vite?.kill();
    await sleep(500);
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

main().catch((e) => {
  console.error(e.message ?? e);
  vite?.kill();
  process.exit(1);
});
