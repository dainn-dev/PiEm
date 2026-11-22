#!/usr/bin/env node
// Kiểm kê giấy phép bên thứ ba của phần được ĐÓNG GÓI vào app (bộ cài desktop, APK, bản web) và sinh thông báo.
//
//   node scripts/licenses.mjs            # sinh tệp, in cảnh báo nếu có giấy phép không hợp (exit 0)
//   node scripts/licenses.mjs --check    # như trên nhưng có vấn đề → exit 1 (release.mjs / android-release.mjs gọi)
//   --no-write                           # chỉ kiểm, không ghi tệp
//   --no-deny                            # --check nhưng không chạy `cargo deny check licenses` (mặc định chạy nếu đã cài)
//   --inject <tên@phiên-bản=SPDX>        # (thử) thêm một crate giả vào đầu vào kiểm, lặp được; tự bật --no-write.
//                                        # Cũng nhận biến môi trường PIEM_LICENSES_INJECT="a@1=GPL-3.0-only,b@2=MIT".
//                                        # Vd: node scripts/licenses.mjs --check --inject fake-gpl@1.0.0=GPL-3.0-only
//
// Sinh ra (đều trong assets/ = publicDir của Vite → vào web/dist → nhúng trong bộ cài / APK, phục vụ trên bản web):
//   assets/THIRD_PARTY_NOTICES.txt      đầy đủ văn bản giấy phép, gom trùng (kèm bộ cài / APK / trang phát hành)
//   assets/third-party-licenses.json    cho trang Cài đặt → Thông tin → Giấy phép bên thứ ba (nạp lười)
//   assets/legal/                       bản sao legal/ (EULA, điều khoản, quyền riêng tư) để app / web mở được
// Đầu ra tất định (sắp xếp, không có thời điểm) → commit được, chỉ đổi khi phụ thuộc đổi.
//
// Phạm vi:
//   - Rust: bao đóng phụ thuộc thường (không dev, không build) của crate được đóng gói — piem-desktop (bộ cài, APK)
//     và piano-wasm (bản web) — trên các target phát hành. Crate nội bộ (path, không publish) là mã PiEm → bỏ qua.
//     apps/server KHÔNG phát hành cho người dùng (chạy trên máy chủ của PiEm) → không vào thông báo; `cargo deny
//     check licenses` (deny.toml) vẫn kiểm cả workspace.
//   - npm: cây `dependencies` (+ optional đã cài) của web/package.json, không tính devDependencies.
//   - Tài nguyên không phải mã: danh sách ASSETS bên dưới (âm mẫu, mô hình, bài hát, Audiveris).
// Không cần công cụ ngoài: đọc `cargo metadata` + tệp LICENSE* trong ~/.cargo/registry và node_modules.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_NOTICES = join(ROOT, 'assets', 'THIRD_PARTY_NOTICES.txt');
const OUT_JSON = join(ROOT, 'assets', 'third-party-licenses.json');
const LEGAL_SRC = join(ROOT, 'legal');
const LEGAL_OUT = join(ROOT, 'assets', 'legal');
/** Tệp trong legal/ chép sang assets/legal/ (app và web mở bằng đường dẫn tương đối `legal/<tệp>`). */
const LEGAL_FILES = ['EULA.txt', 'terms.vi.md', 'terms.en.md', 'privacy.vi.md', 'privacy.en.md', 'payment.vi.md', 'payment.en.md', 'refund.vi.md', 'refund.en.md'];

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const CHECK = flag('check');
const injects = [
  ...argv.flatMap((a, i) => (a === '--inject' && argv[i + 1] ? [argv[i + 1]] : [])),
  ...(process.env.PIEM_LICENSES_INJECT ?? '').split(',').map((s) => s.trim()).filter(Boolean),
];
const WRITE = !flag('no-write') && injects.length === 0;

const die = (msg) => {
  console.error(`✖ ${msg}`);
  process.exit(1);
};

// ───────────────────────────── chính sách ─────────────────────────────

/** Crate được đóng gói vào app. */
const RUST_ROOTS = ['piem-desktop', 'piano-wasm'];
/** Target phát hành: Windows (NSIS), Android arm64, macOS (release-macos.mjs), web (WASM). */
const RUST_TARGETS = ['x86_64-pc-windows-msvc', 'aarch64-linux-android', 'aarch64-apple-darwin', 'x86_64-apple-darwin', 'wasm32-unknown-unknown'];

/**
 * Giấy phép thả lỏng được chấp nhận, theo thứ tự ưu tiên khi chọn trong biểu thức "A OR B".
 * MPL-2.0: copyleft yếu theo từng TỆP — chỉ buộc công bố sửa đổi trên chính tệp MPL; dùng nguyên (không sửa) và liên
 * kết vào app độc quyền là được, chỉ cần kèm thông báo + chỉ chỗ lấy mã nguồn (URL crate) → chấp nhận.
 * CDLA-Permissive-2.0: giấy phép dữ liệu thả lỏng (webpki-roots / chứng chỉ gốc), chỉ cần kèm văn bản.
 */
const ALLOWED = [
  'MIT',
  'Apache-2.0',
  'BSD-3-Clause',
  'BSD-2-Clause',
  'ISC',
  'Zlib',
  '0BSD',
  'Unlicense',
  'CC0-1.0',
  'MIT-0',
  'BSD-1-Clause',
  'BSL-1.0',
  'Unicode-3.0',
  'Unicode-DFS-2016',
  'Apache-2.0 WITH LLVM-exception',
  'CDLA-Permissive-2.0',
  'MPL-2.0',
  // Chỉ cho tài nguyên (âm mẫu): ghi công là đủ.
  'CC-BY-3.0',
  'CC-BY-4.0',
  // Font (Be Vietnam Pro): nhúng / đóng gói tự do, chỉ cấm bán riêng font và phải kèm văn bản giấy phép.
  'OFL-1.1',
];
const RANK = new Map(ALLOWED.map((id, i) => [id, i]));
const isAllowed = (id) => RANK.has(id);

/** Vì sao một giấy phép bị từ chối (để in kèm). */
function denyReason(id) {
  if (/^LGPL/i.test(id)) return 'LGPL — chỉ chấp nhận được khi liên kết động và người dùng thay được thư viện; cần người quyết';
  if (/^AGPL/i.test(id)) return 'AGPL — copyleft mạnh (kể cả qua mạng), không được đóng gói vào app độc quyền';
  if (/^GPL/i.test(id)) return 'GPL — copyleft mạnh, không được đóng gói vào app độc quyền';
  if (/^CC-BY(-NC)?-SA/i.test(id)) return 'CC-BY-SA — chia sẻ tương tự, buộc tác phẩm phái sinh cùng giấy phép';
  if (/-NC\b|-NC-/i.test(id)) return 'NC — cấm dùng thương mại';
  if (/^SSPL/i.test(id)) return 'SSPL — không tương thích phân phối độc quyền';
  if (/^(EUPL|OSL|CPAL|RPL|Sleepycat)/i.test(id)) return 'copyleft mạnh';
  return 'chưa nằm trong danh sách cho phép — xem lại rồi thêm vào ALLOWED nếu là giấy phép thả lỏng';
}

/**
 * Ngoại lệ có lý do: `${hệ}:${tên}` → lý do. Gói ở đây không bị --check chặn dù giấy phép không trong ALLOWED.
 * (Audiveris không cần ngoại lệ: không phải phụ thuộc, không nằm trong gói — xem ASSETS, `bundled: false`.)
 */
const EXCEPTIONS = {};

/** Gói npm nằm trong cây dependencies nhưng KHÔNG vào bản build trình duyệt (bỏ cả cây con). */
const NPM_NOT_BUNDLED = {
  '@napi-rs/canvas': 'optionalDependency của pdfjs-dist, chỉ dùng khi pdf.js chạy trong Node; Vite không đưa vào bản trình duyệt',
};

// ───────────────────────────── tài nguyên không phải mã ─────────────────────────────

const CC_BY_3 = 'https://creativecommons.org/licenses/by/3.0/';

function handsMitText() {
  const p = join(ROOT, 'assets', 'models', 'HANDS-LICENSE.md');
  const m = existsSync(p) ? readFileSync(p, 'utf8').match(/```\r?\n(MIT License[\s\S]*?)```/) : null;
  return m ? m[1] : null;
}

/** Tài nguyên + chương trình ngoài. `bundled: false` = không nằm trong bộ cài / APK → không bị --check tính. */
const ASSETS = [
  {
    name: 'Be Vietnam Pro (font)',
    version: 'fontsource be-vietnam-pro',
    license: 'OFL-1.1',
    author: 'The Be Vietnam Pro Project Authors',
    url: 'https://github.com/bettergui/BeVietnamPro',
    bundled: true,
    note: 'Font của landing page web (assets/fonts/*.woff2), văn bản giấy phép: assets/fonts/OFL.txt.',
    text: () => readFileSync(join(ROOT, 'assets/fonts/OFL.txt'), 'utf8').trim(),
  },
  {
    name: 'Salamander Grand Piano (mp3)',
    version: 'V3',
    license: 'CC-BY-3.0',
    author: 'Alexander Holm',
    url: 'https://archive.org/details/SalamanderGrandPianoV3',
    bundled: true,
    note: 'Âm mẫu piano (assets/samples/salamander/), bản mp3 rút gọn do Tone.js phân phối: https://tonejs.github.io/audio/salamander/',
    text: () =>
      `Salamander Grand Piano — © Alexander Holm.\nLicensed under the Creative Commons Attribution 3.0 Unported License (CC BY 3.0): ${CC_BY_3}\n` +
      'Changes: 30 samples (A0, C1..A7 in minor-third steps, C8) converted to mp3 by the Tone.js project.',
  },
  {
    name: 'FluidR3_GM (MIDI.js Soundfonts, mp3)',
    version: 'gleitz/midi-js-soundfonts@044fab8',
    license: 'CC-BY-3.0',
    author: 'Frank Wen (FluidR3_GM); Benjamin Gleitzman (MIDI.js Soundfonts)',
    url: 'https://github.com/gleitz/midi-js-soundfonts',
    bundled: false,
    note: 'Âm mẫu nhạc cụ bè đệm, app tải từ jsDelivr khi bài cần (web/src/audio/instruments/catalog.ts), không nằm trong bộ cài. Bản sf2 gốc của Frank Wen: MIT; repo MIDI.js Soundfonts: MIT, mẫu mp3 ghi "Creative Commons Attribution 3.0".',
    text: () =>
      'FluidR3_GM soundfont — © Frank Wen (original SoundFont released under the MIT License).\n' +
      'MIDI.js Soundfonts (pre-rendered mp3 samples) — © Benjamin Gleitzman, repository under the MIT License; samples\n' +
      `released under the Creative Commons Attribution 3.0 License (CC BY 3.0): ${CC_BY_3}`,
  },
  {
    name: 'WebXR Input Profiles — generic hand',
    version: '@webxr-input-profiles/assets 1.0.20',
    license: 'MIT',
    author: 'Amazon',
    url: 'https://github.com/immersive-web/webxr-input-profiles',
    bundled: true,
    note: 'Mô hình bàn tay assets/models/hands.glb, đã chỉnh bằng blender/prepare_hands.py (xem assets/models/HANDS-LICENSE.md).',
    text: () => handsMitText(),
  },
  {
    name: 'Bài hát trong thư viện học',
    version: '',
    license: 'Public Domain',
    author: 'Dân ca / tác giả đã mất trên 70 năm',
    url: '',
    bundled: true,
    note: 'Giai điệu phạm vi công cộng, bản phổ do PiEm tự dựng (web/src/learn/songs.ts), không chép bản phổ có bản quyền.',
    text: () =>
      [
        'Melodies in the public domain; arrangements/engravings written for PiEm (web/src/learn/songs.ts):',
        '- Mary Had a Little Lamb — American folk song (19th century)',
        '- Ode to Joy — Ludwig van Beethoven, Symphony No. 9 (1824)',
        '- Frère Jacques — French traditional',
        '- Au clair de la lune — French traditional',
        '- Ah! vous dirai-je, maman (Twinkle Twinkle) — French traditional (18th century)',
        '- Jingle Bells (chorus) — James Lord Pierpont (1857)',
        '- Minuet in G — Christian Petzold (Notebook for Anna Magdalena Bach, 1725)',
        'assets/songs/demo.mid (Ode to Joy) is generated by PiEm (cargo run -p piano-core --example make_demo).',
      ].join('\n'),
  },
  {
    name: 'Audiveris',
    version: '',
    license: 'AGPL-3.0-or-later',
    author: 'Hervé Bitteur và cộng sự',
    url: 'https://github.com/Audiveris/audiveris',
    bundled: false,
    note:
      'Nhận dạng PDF/ảnh → bản nhạc (OMR). KHÔNG nằm trong bộ cài / APK: bản desktop tìm Audiveris người dùng tự cài ' +
      '(biến AUDIVERIS hoặc thư mục cài mặc định, crates/omr) và gọi như chương trình riêng; bản web gửi tới máy chủ PiEm chạy ' +
      'Audiveris không sửa đổi. PiEm không sửa, không liên kết Audiveris. Mã nguồn: https://github.com/Audiveris/audiveris',
    text: () =>
      'Audiveris is free software licensed under the GNU Affero General Public License v3.0 (or later).\n' +
      'PiEm does not include, modify or link Audiveris; it runs an Audiveris installation as a separate program.\n' +
      'Source code: https://github.com/Audiveris/audiveris — License: https://www.gnu.org/licenses/agpl-3.0.html',
  },
];

// ───────────────────────────── SPDX ─────────────────────────────

/** Phân tích biểu thức SPDX (OR / AND / WITH / ngoặc; "A/B" kiểu cũ = OR) thành cây. */
function parseSpdx(expr) {
  const tokens = expr.replace(/\s*\/\s*/g, ' OR ').match(/\(|\)|[^\s()]+/g) ?? [];
  let i = 0;
  const kw = (k) => tokens[i]?.toUpperCase() === k;
  function primary() {
    const tk = tokens[i++];
    if (tk === '(') {
      const e = orExpr();
      if (tokens[i++] !== ')') throw new Error(`thiếu ")" trong "${expr}"`);
      return e;
    }
    if (!tk || /^(AND|OR|WITH|\))$/i.test(tk)) throw new Error(`biểu thức SPDX hỏng: "${expr}"`);
    let id = tk;
    if (kw('WITH')) {
      i++;
      id = `${id} WITH ${tokens[i++]}`;
    }
    return { id };
  }
  function andExpr() {
    const xs = [primary()];
    while (kw('AND')) (i++, xs.push(primary()));
    return xs.length === 1 ? xs[0] : { and: xs };
  }
  function orExpr() {
    const xs = [andExpr()];
    while (kw('OR')) (i++, xs.push(andExpr()));
    return xs.length === 1 ? xs[0] : { or: xs };
  }
  const e = orExpr();
  if (i !== tokens.length) throw new Error(`biểu thức SPDX hỏng: "${expr}"`);
  return e;
}

/** Chọn tổ hợp giấy phép được phép tốt nhất (mảng id phải tuân thủ cùng lúc), hoặc null nếu không có. */
function choose(node) {
  if (node.id) return isAllowed(node.id) ? [node.id] : null;
  if (node.and) {
    const parts = node.and.map(choose);
    return parts.every(Boolean) ? [...new Set(parts.flat())] : null;
  }
  const opts = node.or.map(choose).filter(Boolean);
  if (opts.length === 0) return null;
  const score = (ids) => ids.reduce((s, id) => s + RANK.get(id), 0) + ids.length * 100;
  return opts.sort((a, b) => score(a) - score(b))[0];
}

const allIds = (node) => (node.id ? [node.id] : (node.and ?? node.or).flatMap(allIds));

/** Đánh giá một biểu thức: { chosen, problem }. */
function evaluate(expr) {
  if (!expr || !expr.trim()) return { chosen: null, problem: 'không rõ giấy phép (không có trường license)' };
  let tree;
  try {
    tree = parseSpdx(expr.trim());
  } catch (e) {
    return { chosen: null, problem: `không đọc được giấy phép: ${e.message}` };
  }
  const chosen = choose(tree);
  if (chosen) return { chosen, problem: null };
  const bad = [...new Set(allIds(tree).filter((id) => !isAllowed(id)))];
  return { chosen: null, problem: bad.map((id) => `${id}: ${denyReason(id)}`).join('; ') };
}

// ───────────────────────────── văn bản giấy phép ─────────────────────────────

const LICENSE_FILE_RE = /^(licen[cs]e|copying|copyright|notice|unlicense)([-._].*)?$/i;

/** Đoán giấy phép theo tên tệp (LICENSE-MIT, license-apache-2.0…); null nếu tên chung chung. */
function idFromName(file) {
  const f = file.toLowerCase();
  if (/^notice/.test(f)) return ['NOTICE'];
  if (/^unlicense/.test(f) || /unlicense/.test(f)) return ['Unlicense'];
  if (/apache/.test(f)) return ['Apache-2.0'];
  if (/(^|[-._])mit([-._]|$)/.test(f)) return ['MIT'];
  if (/0bsd/.test(f)) return ['0BSD'];
  if (/bsd/.test(f)) return ['BSD'];
  if (/zlib/.test(f)) return ['Zlib'];
  if (/isc/.test(f)) return ['ISC'];
  if (/unicode/.test(f)) return ['Unicode'];
  if (/mpl|mozilla/.test(f)) return ['MPL-2.0'];
  if (/boost|bsl/.test(f)) return ['BSL-1.0'];
  if (/cc0/.test(f)) return ['CC0-1.0'];
  if (/lgpl/.test(f)) return ['LGPL'];
  if (/gpl/.test(f)) return ['GPL'];
  return null;
}

/** Đoán giấy phép theo nội dung (một tệp có thể chứa nhiều giấy phép). */
function idsFromText(text) {
  const t = text.slice(0, 20000);
  const out = new Set();
  if (/Apache License,?\s+Version 2\.0/i.test(t)) out.add('Apache-2.0');
  if (/Mozilla Public License,?\s+(Version|v\.?)\s*2\.0/i.test(t)) out.add('MPL-2.0');
  // Văn bản MPL-2.0 nhắc tới GPL/LGPL/AGPL ("Secondary Licenses") → không tính là GPL.
  if (out.has('MPL-2.0')) {
    // bỏ qua
  } else if (/GNU LESSER GENERAL PUBLIC/i.test(t)) out.add('LGPL');
  else if (/GNU AFFERO GENERAL PUBLIC/i.test(t)) out.add('AGPL');
  else if (/GNU GENERAL PUBLIC LICENSE/i.test(t)) out.add('GPL');
  if (/This is free and unencumbered software released into the public domain/i.test(t)) out.add('Unlicense');
  if (/Boost Software License/i.test(t)) out.add('BSL-1.0');
  if (/UNICODE LICENSE|Unicode, Inc\.|UNICODE, INC\./i.test(t)) out.add('Unicode');
  if (/Community Data License Agreement/i.test(t)) out.add('CDLA-Permissive-2.0');
  if (/CC0 1\.0|Creative Commons Zero|Creative Commons Legal Code\s+CC0/i.test(t)) out.add('CC0-1.0');
  if (/Permission is hereby granted, free of charge/i.test(t)) out.add('MIT');
  if (/Permission to use, copy, modify, and\/or distribute this software for any\s+purpose with or without fee is hereby granted/i.test(t)) {
    out.add(/provided that the above\s+copyright notice and this permission notice appear in all copies/i.test(t) ? 'ISC' : '0BSD');
  }
  if (/altered source versions must be plainly marked/i.test(t)) out.add('Zlib');
  if (/Redistribution and use in source and binary forms/i.test(t)) out.add('BSD');
  return [...out];
}

/** "BSD-3-Clause" → "BSD", "Unicode-3.0" → "Unicode", "Apache-2.0 WITH LLVM-exception" → "Apache-2.0"… */
function family(id) {
  const base = id.split(' WITH ')[0];
  if (/^BSD-/.test(base)) return 'BSD';
  if (/^Unicode/.test(base)) return 'Unicode';
  if (base === 'MIT-0') return 'MIT';
  return base;
}

const norm = (s) =>
  s
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .trim();

/** Mẫu cho giấy phép có dòng bản quyền riêng, dùng khi gói không kèm tệp. */
const TEMPLATES = {
  MIT: (c) => `MIT License

Copyright (c) ${c}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`,
  'BSD-2-Clause': (c) => `BSD 2-Clause License

Copyright (c) ${c}

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`,
  'BSD-3-Clause': (c) => `BSD 3-Clause License

Copyright (c) ${c}

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`,
  ISC: (c) => `ISC License

Copyright (c) ${c}

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`,
  '0BSD': (c) => `Zero-Clause BSD

Copyright (c) ${c}

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`,
  Zlib: (c) => `zlib License

Copyright (c) ${c}

This software is provided 'as-is', without any express or implied
warranty. In no event will the authors be held liable for any damages
arising from the use of this software.

Permission is granted to anyone to use this software for any purpose,
including commercial applications, and to alter it and redistribute it
freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not
   claim that you wrote the original software. If you use this software
   in a product, an acknowledgment in the product documentation would be
   appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not be
   misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.`,
};
TEMPLATES['MIT-0'] = TEMPLATES.MIT;
TEMPLATES['BSD-1-Clause'] = TEMPLATES['BSD-2-Clause'];

/** Đọc các tệp giấy phép trong thư mục gói: [{ file, text, ids }]. */
function licenseFiles(dir) {
  if (!dir || !existsSync(dir)) return [];
  const out = [];
  for (const file of readdirSync(dir).sort()) {
    if (!LICENSE_FILE_RE.test(file)) continue;
    const p = join(dir, file);
    try {
      if (!statSync(p).isFile()) continue;
      const text = norm(readFileSync(p, 'utf8'));
      if (!text) continue;
      out.push({ file, text, ids: idFromName(file) ?? idsFromText(text) });
    } catch {
      // tệp không đọc được → bỏ
    }
  }
  return out;
}

// ───────────────────────────── Rust ─────────────────────────────

function rustPackages() {
  const args = ['metadata', '--format-version', '1', '--locked', ...RUST_TARGETS.flatMap((t) => ['--filter-platform', t])];
  const r = spawnSync('cargo', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 512 << 20 });
  if (r.status !== 0) die(`cargo metadata thất bại (Cargo.lock lệch Cargo.toml? chạy cargo build trước):\n${r.stderr}`);
  const meta = JSON.parse(r.stdout);
  const byId = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const roots = meta.packages.filter((p) => p.source == null && RUST_ROOTS.includes(p.name));
  if (roots.length !== RUST_ROOTS.length) die(`không thấy đủ crate gốc ${RUST_ROOTS.join(', ')} trong workspace`);
  const parent = new Map(roots.map((p) => [p.id, null]));
  const queue = roots.map((p) => p.id);
  while (queue.length) {
    const id = queue.shift();
    for (const d of nodes.get(id)?.deps ?? []) {
      // Chỉ phụ thuộc thường (kind null); dev / build không vào bản phát hành.
      if (!d.dep_kinds.some((k) => k.kind == null) || parent.has(d.pkg)) continue;
      parent.set(d.pkg, id);
      queue.push(d.pkg);
    }
  }
  const chain = (id) => {
    const names = [];
    for (let cur = id; cur; cur = parent.get(cur)) names.unshift(byId.get(cur).name);
    return names.join(' → ');
  };
  const out = [];
  for (const id of parent.keys()) {
    const p = byId.get(id);
    if (p.source == null) continue; // crate nội bộ PiEm
    out.push({
      kind: 'rust',
      name: p.name,
      version: p.version,
      license: p.license ?? null,
      licenseFile: p.license_file ?? null,
      url: p.repository ?? p.homepage ?? `https://crates.io/crates/${p.name}`,
      authors: p.authors ?? [],
      dir: dirname(p.manifest_path),
      via: chain(id),
    });
  }
  return out;
}

// ───────────────────────────── npm ─────────────────────────────

function npmUrl(pj) {
  let u = typeof pj.repository === 'string' ? pj.repository : pj.repository?.url;
  if (u) {
    u = u.replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://');
    if (/^github:/.test(u)) u = `https://github.com/${u.slice(7)}`;
    else if (/^[\w.-]+\/[\w.-]+$/.test(u)) u = `https://github.com/${u}`;
    if (/^https?:\/\//.test(u)) return u;
  }
  return pj.homepage ?? `https://www.npmjs.com/package/${pj.name}`;
}

function npmLicense(pj) {
  if (typeof pj.license === 'string') return pj.license;
  if (pj.license?.type) return pj.license.type;
  if (Array.isArray(pj.licenses)) {
    const ids = pj.licenses.map((l) => (typeof l === 'string' ? l : l?.type)).filter(Boolean);
    return ids.length ? (ids.length > 1 ? `(${ids.join(' OR ')})` : ids[0]) : null;
  }
  return null;
}

function npmPackages(missing) {
  const top = resolve(ROOT);
  const resolveDir = (name, from) => {
    for (let d = from; d.startsWith(top); ) {
      const p = join(d, 'node_modules', name, 'package.json');
      if (existsSync(p)) return dirname(p);
      const up = dirname(d);
      if (up === d) break;
      d = up;
    }
    return null;
  };
  const seen = new Map();
  const walk = (dir, via) => {
    const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const optional = pj.optionalDependencies ?? {};
    for (const name of Object.keys({ ...pj.dependencies, ...optional }).sort()) {
      if (NPM_NOT_BUNDLED[name]) continue;
      const d = resolveDir(name, dir);
      if (!d) {
        if (!(name in optional)) missing.push(`npm: thiếu ${name} (cần bởi ${via}) — chạy npm install`);
        continue;
      }
      if (seen.has(d)) continue;
      const q = JSON.parse(readFileSync(join(d, 'package.json'), 'utf8'));
      const chain = `${via} → ${q.name}`;
      seen.set(d, {
        kind: 'npm',
        name: q.name,
        version: q.version,
        license: npmLicense(q),
        licenseFile: null,
        url: npmUrl(q),
        authors: [typeof q.author === 'string' ? q.author : q.author?.name].filter(Boolean),
        dir: d,
        via: chain,
      });
      walk(d, chain);
    }
  };
  walk(join(ROOT, 'web'), 'web');
  return [...seen.values()];
}

// ───────────────────────────── gộp ─────────────────────────────

function injected() {
  return injects.map((s) => {
    const m = s.match(/^(.+?)@([^=]+)=(.*)$/);
    if (!m) die(`--inject phải có dạng tên@phiên-bản=SPDX, nhận "${s}"`);
    return { kind: 'rust', name: m[1], version: m[2], license: m[3] || null, licenseFile: null, url: '', authors: [], dir: null, via: '(--inject, thử)' };
  });
}

const missing = [];
const packages = [...rustPackages(), ...npmPackages(missing), ...injected()].sort(
  (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }),
);

const problems = [...missing];
const warnings = [];
const mpl = []; // MPL-2.0: copyleft theo tệp, chấp nhận (xem ALLOWED) — chỉ liệt kê
for (const p of packages) {
  p.files = licenseFiles(p.dir);
  let { chosen, problem } = evaluate(p.license);
  if (!p.license && p.licenseFile) {
    // Chỉ có license-file: đoán theo nội dung tệp.
    const f = p.files.find((x) => x.file === p.licenseFile.split(/[\\/]/).pop()) ?? p.files[0];
    const ids = f ? idsFromText(f.text) : [];
    const guess = ids.length === 1 ? { MIT: 'MIT', 'Apache-2.0': 'Apache-2.0', ISC: 'ISC', Zlib: 'Zlib' }[ids[0]] : undefined;
    if (guess) ({ chosen, problem } = { chosen: [guess], problem: null });
    else problem = `chỉ có license-file "${p.licenseFile}", không đoán được giấy phép`;
    p.license = guess ? `${guess} (theo ${p.licenseFile})` : `LicenseRef-file:${p.licenseFile}`;
  }
  p.chosen = chosen;
  const exc = EXCEPTIONS[`${p.kind}:${p.name}`];
  if (problem && exc) warnings.push(`${p.kind} ${p.name}@${p.version} (${p.license}): miễn theo ngoại lệ — ${exc}`);
  else if (problem) problems.push(`${p.kind}  ${p.name}@${p.version}  [${p.license ?? '—'}]  ${problem}\n      kéo vào bởi: ${p.via}`);
  if (chosen?.includes('MPL-2.0')) mpl.push(`${p.name}@${p.version}`);
}

// Văn bản chuẩn (không có dòng bản quyền riêng) gom từ chính các gói, dùng khi một gói không kèm tệp.
const pool = new Map();
for (const p of packages) {
  for (const f of p.files) {
    if (f.ids.length !== 1) continue;
    const fam = f.ids[0];
    if (!['Apache-2.0', 'MPL-2.0', 'Unicode', 'BSL-1.0', 'Unlicense', 'CC0-1.0', 'CDLA-Permissive-2.0'].includes(fam)) continue;
    const m = pool.get(fam) ?? new Map();
    m.set(f.text, (m.get(f.text) ?? 0) + 1);
    pool.set(fam, m);
  }
}
const canonical = (fam) => [...(pool.get(fam)?.entries() ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

// Mỗi gói → danh sách văn bản (id theo băm, gom trùng).
const texts = new Map(); // text → { id, label, users: [] }
const textId = (text, label, user) => {
  let e = texts.get(text);
  if (!e) {
    e = { id: createHash('sha256').update(text).digest('hex').slice(0, 12), label, text, users: [] };
    texts.set(text, e);
  }
  e.users.push(user);
  return e.id;
};

let fallbackCount = 0;
for (const p of packages) {
  const user = `${p.name} ${p.version}`;
  const ids = [];
  if (p.chosen) {
    const fams = new Set(p.chosen.map(family));
    const picked = p.files.filter((f) => f.ids.includes('NOTICE') || f.ids.length === 0 || f.ids.some((x) => fams.has(x)));
    for (const f of picked) ids.push(textId(f.text, f.ids.filter((x) => x !== 'NOTICE').join(' + ') || (f.ids[0] ?? p.license), user));
    // Giấy phép đã chọn nhưng gói không kèm tệp tương ứng → mẫu / văn bản chuẩn.
    for (const id of p.chosen) {
      if (picked.some((f) => f.ids.includes(family(id)))) continue;
      const holder = p.authors.length ? p.authors.join(', ').replace(/\s*<[^>]*>/g, '') : `the ${p.name} authors`;
      const tpl = TEMPLATES[id];
      const text = tpl ? tpl(holder) : canonical(family(id));
      if (text) {
        ids.push(textId(norm(text), id, user));
        fallbackCount++;
      } else {
        warnings.push(`${p.kind} ${user}: không tìm được văn bản ${id} (gói không kèm tệp) → ghi link SPDX`);
        ids.push(textId(`${id}: https://spdx.org/licenses/${id.split(' WITH ')[0]}.html`, id, user));
      }
    }
  } else {
    for (const f of p.files) ids.push(textId(f.text, f.ids.join(' + ') || '?', user));
  }
  p.textIds = [...new Set(ids)];
}

const assets = ASSETS.map((a) => {
  const text = a.text();
  const user = `${a.name}${a.version ? ` ${a.version}` : ''}`;
  if (a.bundled && a.license !== 'Public Domain') {
    const { problem } = evaluate(a.license);
    if (problem) problems.push(`asset  ${a.name}  [${a.license}]  ${problem}`);
  }
  if (!text) problems.push(`asset  ${a.name}: thiếu văn bản giấy phép`);
  return { ...a, textIds: text ? [textId(norm(text), a.license, user)] : [] };
});

// ───────────────────────────── ghi ─────────────────────────────

const rust = packages.filter((p) => p.kind === 'rust');
const npm = packages.filter((p) => p.kind === 'npm');
const dist = (list) => {
  const c = {};
  for (const p of list) {
    const k = p.chosen ? p.chosen.join(' AND ') : `✖ ${p.license ?? '?'}`;
    c[k] = (c[k] ?? 0) + 1;
  }
  return Object.entries(c).sort((a, b) => b[1] - a[1]);
};

const textList = [...texts.values()].sort((a, b) => a.label.localeCompare(b.label) || b.users.length - a.users.length || a.id.localeCompare(b.id));

if (WRITE) {
  const rule = '='.repeat(100);
  const lines = [
    'PiEm — THÔNG BÁO BÊN THỨ BA / THIRD-PARTY NOTICES',
    '',
    'PiEm là phần mềm độc quyền (xem LICENSE và EULA). PiEm sử dụng các thành phần và tài nguyên của bên thứ ba dưới đây,',
    'mỗi thành phần theo giấy phép riêng của nó. Với thành phần có nhiều giấy phép để chọn (vd. "MIT OR Apache-2.0"),',
    'PiEm dùng theo giấy phép ghi ở cột "dùng theo".',
    'PiEm is proprietary software (see LICENSE and the EULA). It uses the third-party components and assets listed below,',
    'each under its own license. Where a component offers a choice of licenses, PiEm uses the one shown as "used under".',
    '',
    'Tệp này được sinh tự động bởi scripts/licenses.mjs — đừng sửa tay. / Generated by scripts/licenses.mjs — do not edit.',
    '',
    rule,
    'PHẦN 1. TÀI NGUYÊN VÀ CHƯƠNG TRÌNH NGOÀI / ASSETS AND EXTERNAL PROGRAMS',
    rule,
    '',
  ];
  for (const a of assets) {
    lines.push(`* ${a.name}${a.version ? ` (${a.version})` : ''}`);
    lines.push(`  Tác giả / Author: ${a.author}`);
    lines.push(`  Giấy phép / License: ${a.license}${a.bundled ? '' : '  — không nằm trong bộ cài / not included in the installer'}`);
    if (a.url) lines.push(`  Nguồn / Source: ${a.url}`);
    lines.push(`  ${a.note}`, '');
    for (const id of a.textIds) lines.push(...[...texts.values()].find((e) => e.id === id).text.split('\n').map((l) => `    ${l}`));
    lines.push('');
  }
  lines.push(rule, `PHẦN 2. THÀNH PHẦN PHẦN MỀM / SOFTWARE COMPONENTS (${rust.length} Rust crates, ${npm.length} npm packages)`, rule, '');
  for (const p of packages) {
    lines.push(`${p.kind.padEnd(5)} ${`${p.name} ${p.version}`.padEnd(48)} ${(p.license ?? '?').padEnd(36)} dùng theo / used under: ${p.chosen?.join(' AND ') ?? '?'}`);
    lines.push(`      ${p.url}  [${p.textIds.map((x) => `#${x}`).join(' ')}]`);
  }
  lines.push('', rule, 'PHẦN 3. VĂN BẢN GIẤY PHÉP / LICENSE TEXTS', rule);
  for (const e of textList) {
    lines.push('', '-'.repeat(100), `#${e.id}  ${e.label}`, `Áp dụng cho / Applies to: ${[...new Set(e.users)].join(', ')}`, '-'.repeat(100), '', e.text);
  }
  mkdirSync(dirname(OUT_NOTICES), { recursive: true });
  writeFileSync(OUT_NOTICES, lines.join('\n') + '\n');

  const json = {
    generatedBy: 'scripts/licenses.mjs',
    counts: { rust: rust.length, npm: npm.length, assets: assets.length, texts: textList.length },
    components: [
      ...assets.map((a) => ({ kind: 'asset', name: a.name, version: a.version, license: a.license, author: a.author, url: a.url, bundled: a.bundled, note: a.note, texts: a.textIds })),
      ...packages.map((p) => ({ kind: p.kind, name: p.name, version: p.version, license: p.license ?? '', used: p.chosen?.join(' AND ') ?? '', url: p.url, texts: p.textIds })),
    ],
    texts: Object.fromEntries(textList.map((e) => [e.id, e.text])),
  };
  writeFileSync(OUT_JSON, JSON.stringify(json) + '\n');

  mkdirSync(LEGAL_OUT, { recursive: true });
  for (const f of LEGAL_FILES) {
    const src = join(LEGAL_SRC, f);
    if (existsSync(src)) copyFileSync(src, join(LEGAL_OUT, f));
    else problems.push(`thiếu legal/${f} (EULA / điều khoản phải kèm bản phát hành)`);
  }
}

// ───────────────────────────── cargo deny (toàn workspace, kể cả apps/server) ─────────────────────────────

if (CHECK && !flag('no-deny')) {
  if (spawnSync('cargo', ['deny', '--version'], { encoding: 'utf8' }).status !== 0) {
    warnings.push('chưa cài cargo-deny → bỏ qua `cargo deny check licenses` (cài: cargo install cargo-deny --locked)');
  } else {
    const r = spawnSync('cargo', ['deny', '--locked', 'check', 'licenses'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
    if (r.status !== 0) {
      const errs = (r.stderr ?? '').split('\n').filter((l) => /^error|^\s*[├└]|^\s+\d+ │/.test(l)).slice(0, 40).join('\n      ');
      problems.push(`cargo deny check licenses thất bại (deny.toml):\n      ${errs || (r.stderr ?? '').trim().slice(-2000)}`);
    } else {
      console.log('✔ cargo deny check licenses');
    }
  }
}

// ───────────────────────────── báo cáo ─────────────────────────────

const fmtDist = (d) => d.map(([k, n]) => `${n}× ${k}`).join(', ');
console.log(`Rust: ${rust.length} crate (gốc: ${RUST_ROOTS.join(', ')}) — ${fmtDist(dist(rust))}`);
console.log(`npm : ${npm.length} gói (dependencies của web) — ${fmtDist(dist(npm))}`);
console.log(`Tài nguyên: ${assets.length} (${assets.filter((a) => !a.bundled).map((a) => a.name).join(', ')} không nằm trong gói)`);
console.log(`Văn bản giấy phép: ${textList.length} (sau gom trùng; ${fallbackCount} lấy từ mẫu / văn bản chuẩn vì gói không kèm tệp)`);
if (WRITE) console.log(`✔ ${[OUT_NOTICES, OUT_JSON, LEGAL_OUT].map((p) => p.slice(ROOT.length + 1).replace(/\\/g, '/')).join(', ')}`);
if (mpl.length) console.log(`ℹ MPL-2.0 (copyleft theo tệp, dùng nguyên + kèm thông báo/link mã nguồn): ${mpl.join(', ')}`);
for (const w of warnings) console.log(`⚠ ${w}`);
if (problems.length) {
  console.error(`\n${CHECK ? '✖' : '⚠'} ${problems.length} giấy phép không hợp / không rõ trong phần được đóng gói:`);
  for (const p of problems) console.error(`  - ${p}`);
  if (CHECK) {
    console.error('\nSửa: bỏ / thay phụ thuộc, hoặc (nếu đã xem xét kỹ) thêm vào EXCEPTIONS trong scripts/licenses.mjs kèm lý do.');
    process.exit(1);
  }
} else {
  console.log('✔ không có giấy phép bị từ chối trong phần được đóng gói');
}
