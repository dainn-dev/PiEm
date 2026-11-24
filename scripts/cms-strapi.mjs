// CMS nội dung học (Strapi 5, project trong cms/strapi): 3 lệnh setup / seed / pull cho scripts/cms.mjs.
// Schema là code trong cms/strapi/src (Strapi đọc khi khởi động); lệnh setup dựng vai trò + quyền, nhãn tiếng Việt cho
// màn hình soạn, và in API token cho seed / pull.
//
// Mô hình (cặp trường _vi / _en để soạn hai ngôn ngữ trên một màn hình) — content/ ⇄ CMS khớp từng byte:
//   course · unit · lesson · song — mã ổn định nằm ở trường `slug` (Strapi dùng documentId riêng).
//   lesson.objectives / theory / activities là component lặp (lesson.objective, lesson.theory-card, lesson.activity).
// Bài học / bài hát dùng Nháp / Xuất bản có sẵn của Strapi: chỉ bản đã xuất bản được kéo về. Trường `review`
// (nhap / cho_duyet) là bước "gửi duyệt" của giáo viên — Review Workflows của Strapi là tính năng trả phí.
//
// Vai trò (người dùng của trang quản trị):
//   PiEm · Biên tập   tạo / sửa / xoá / xuất bản mọi thứ.
//   PiEm · Giáo viên  đọc khoá / chương / mọi bài; tạo bài; sửa / xoá bài do mình tạo (điều kiện "is creator");
//                     KHÔNG có quyền xuất bản → mọi sửa đổi chỉ là bản nháp cho tới khi biên tập viên xuất bản.
//
// Biến môi trường: STRAPI_URL, STRAPI_TOKEN (API token full-access — setup in ra lần đầu / khi --new-token),
// STRAPI_ADMIN_EMAIL / STRAPI_ADMIN_PASSWORD (chỉ cho setup). Strapi giới hạn số lần đăng nhập quản trị (429 khi chạy
// setup dồn dập) — chờ vài phút.

const TYPES = { course: 'courses', unit: 'units', lesson: 'lessons', song: 'songs', campaign: 'campaigns', 'promo-code': 'promo-codes', pricing: 'pricings' };
/** Loại có Bản nháp / Xuất bản (Biên tập được quyền xuất bản). */
const PUBLISHABLE = ['lesson', 'song', 'campaign', 'promo-code', 'pricing'];
/** Chỉ Super Admin sửa được (vai trò Biên tập không được cấp quyền): bảng giá. */
const ADMIN_ONLY = ['pricing'];
const uid = (t) => `api::${t}.${t}`;
const FIELDS = {
  course: ['slug', 'sort', 'title_vi', 'title_en', 'tagline_vi', 'tagline_en', 'description_vi', 'description_en', 'sequential', 'units'],
  unit: ['slug', 'course', 'sort', 'title_vi', 'title_en', 'goal_vi', 'goal_en', 'outcome_vi', 'outcome_en', 'pro', 'lessons'],
  lesson: [
    'slug', 'unit', 'sort', 'review', 'title_vi', 'title_en', 'summary_vi', 'summary_en', 'minutes', 'skill_vi', 'skill_en', 'tip_vi', 'tip_en',
    'objectives.vi', 'objectives.en',
    'theory.title_vi', 'theory.title_en', 'theory.body_vi', 'theory.body_en', 'theory.diagram',
    'activities.step', 'activities.mode', 'activities.optional', 'activities.note_vi', 'activities.note_en',
  ],
  song: ['slug', 'sort', 'review', 'title_vi', 'title_en', 'origin_vi', 'origin_en', 'genre', 'level', 'tempo', 'meter_beats', 'meter_unit', 'fifths', 'rh', 'lh', 'chords', 'lyrics', 'pattern', 'pro'],
  campaign: ['slug', 'title', 'badge', 'banner_url', 'content', 'action_type', 'action_label', 'action_url', 'promo_code', 'target_plan', 'priority', 'start_at', 'end_at'],
  'promo-code': ['code', 'kind', 'value', 'days', 'plans', 'first_purchase_only', 'max_uses', 'starts_at', 'expires_at', 'plan'],
  pricing: [
    'price_month', 'price_year', 'price_lifetime',
    'sale_label', 'sale_percent', 'sale_price_month', 'sale_price_year', 'sale_price_lifetime', 'sale_starts_at', 'sale_ends_at',
  ],
};

// Nhãn tiếng Việt trong màn hình soạn (mặc định Strapi hiện tên trường).
const LABELS = {
  slug: ['Mã', 'Chữ thường, số, dấu chấm / gạch ngang. Tiến độ học gắn theo mã — không đổi sau khi xuất bản.'],
  sort: ['Thứ tự', 'Số nhỏ đứng trước (10, 20, 30…)'],
  review: ['Trạng thái soạn', 'nhap = đang soạn · cho_duyet = gửi biên tập viên duyệt (chỉ biên tập viên xuất bản được)'],
  course: ['Khoá học'],
  unit: ['Chương'],
  units: ['Các chương'],
  lessons: ['Các bài học'],
  title: ['Tiêu đề chiến dịch'],
  badge: ['Nhãn nổi bật', 'vd: GIẢM 50%, MỚI, HOT'],
  banner_url: ['Link ảnh banner', 'Tỷ lệ 16:9 hoặc ảnh banner ngang'],
  content: ['Nội dung thông báo / ưu đãi', 'Văn bản chi tiết hiển thị trên popup'],
  action_type: ['Hành động', 'upgrade = Nâng cấp Pro · link = Mở URL ngoài · info = Đã hiểu (đóng)'],
  action_label: ['Nhãn nút bấm', 'vd: Nâng cấp ngay, Xem chi tiết, Đã hiểu'],
  action_url: ['Đường dẫn ngoài (khi action_type = link)'],
  promo_code: ['Mã khuyến mãi', 'Tự động điền khi user bấm Nâng cấp'],
  code: ['Mã', 'Người dùng nhập ở ô mã ưu đãi (Tài khoản / bảng Nâng cấp); 3–40 ký tự A–Z, 0–9, - _ (không phân biệt hoa thường)'],
  plan: ['Gói', 'pro'],
  kind: [
    'Loại mã',
    'days = tặng ngày Pro (bấm Kích hoạt, không mua) · percent = giảm % khi mua · amount = giảm số tiền khi mua · bonus = mua gói tháng / năm được tặng thêm ngày. Mã giảm giá không cộng dồn với flash sale: giá nào tốt hơn cho khách thì áp',
  ],
  value: ['Giá trị', 'percent: % giảm (1–90) · amount: số đồng giảm (giá sau giảm không dưới 1.000 đ) · bonus: số ngày tặng thêm. Bỏ trống với loại days'],
  days: ['Số ngày Pro', 'Chỉ cho loại days. Bỏ trống = Pro không hết hạn'],
  plans: ['Gói áp dụng', 'Bỏ trống = mọi gói; hoặc liệt kê, cách nhau dấu phẩy: pro_month, pro_year, pro_lifetime (bonus không áp cho pro_lifetime)'],
  first_purchase_only: ['Chỉ lần mua đầu', 'Chỉ tài khoản chưa từng thanh toán đơn nào (không dùng cho loại days)'],
  starts_at: ['Bắt đầu dùng được từ', 'Bỏ trống = dùng được ngay'],
  max_uses: ['Số lượt tối đa', '0 = không giới hạn; mỗi tài khoản dùng một lần. Mã khi mua chỉ tính lượt khi đơn đã thanh toán'],
  expires_at: ['Hạn dùng mã', 'Bỏ trống = không hết hạn. Gỡ xuất bản mã = mã hết hạn ngay'],
  target_plan: [
    'Đối tượng',
    'free_only = Chưa có Pro (kể cả khách, người đang dùng thử) · all = Toàn bộ · trial = Đang dùng thử Pro · lapsed = Từng có Pro / dùng thử nay đã hết (win-back)',
  ],
  price_month: ['Giá gói 1 tháng (đ)', 'Số nguyên, vd 99000. Bấm Xuất bản để áp dụng; đơn đã tạo giữ giá cũ'],
  price_year: ['Giá gói 1 năm (đ)', 'vd 399000. App tự tính % tiết kiệm so với 12 tháng'],
  price_lifetime: ['Giá gói trọn đời (đ)', 'vd 999000'],
  sale_label: ['Nhãn flash sale', 'vd Black Friday — hiện cạnh giá gạch ngang. Để trống cả mục sale = không sale'],
  sale_percent: ['Sale: % giảm mọi gói', '1–90. Tự áp, không cần mã; gói có giá sale riêng thì dùng giá riêng'],
  sale_price_month: ['Sale: giá gói 1 tháng (đ)', 'Tuỳ chọn, thấp hơn giá thường'],
  sale_price_year: ['Sale: giá gói 1 năm (đ)', 'Tuỳ chọn, thấp hơn giá thường'],
  sale_price_lifetime: ['Sale: giá gói trọn đời (đ)', 'Tuỳ chọn, thấp hơn giá thường'],
  sale_starts_at: ['Sale bắt đầu', 'Bỏ trống = ngay khi xuất bản'],
  sale_ends_at: ['Sale kết thúc', 'App hiện ngày kết thúc / đếm ngược. Bỏ trống = tới khi xoá sale'],
  priority: ['Độ ưu tiên', 'Số lớn ưu tiên hiển thị trước (mặc định 10)'],
  start_at: ['Thời gian bắt đầu'],
  end_at: ['Thời gian kết thúc'],
  title_vi: ['Tên (tiếng Việt)'],
  title_en: ['Tên (English)'],
  tagline_vi: ['Câu giới thiệu (tiếng Việt)'],
  tagline_en: ['Câu giới thiệu (English)'],
  description_vi: ['Mô tả (tiếng Việt)'],
  description_en: ['Mô tả (English)'],
  sequential: ['Học theo thứ tự'],
  goal_vi: ['Mục tiêu chương (tiếng Việt)'],
  goal_en: ['Mục tiêu chương (English)'],
  outcome_vi: ['Sau chương này người học có thể… (tiếng Việt)'],
  outcome_en: ['Sau chương này người học có thể… (English)'],
  pro: ['Thuộc gói Pro'],
  summary_vi: ['Tóm tắt (tiếng Việt)'],
  summary_en: ['Tóm tắt (English)'],
  minutes: ['Thời lượng (phút)'],
  skill_vi: ['Kỹ năng đạt được (tiếng Việt)'],
  skill_en: ['Kỹ năng đạt được (English)'],
  tip_vi: ['Mẹo (tiếng Việt)'],
  tip_en: ['Mẹo (English)'],
  objectives: ['Sau bài này bạn sẽ…', 'Mỗi dòng một việc làm được, kiểm chứng bằng một hoạt động'],
  theory: ['Thẻ lý thuyết', 'Sơ đồ: JSON, xem content/README.md'],
  activities: ['Hoạt động có chấm điểm', 'Mã bài tập (vd read-treble) hoặc song:<mã bài hát>[~kiểu đệm | #tầng]'],
  origin_vi: ['Tác giả / nguồn gốc (tiếng Việt)', 'Chỉ bài phạm vi công cộng hoặc đã có giấy phép'],
  origin_en: ['Tác giả / nguồn gốc (English)'],
  genre: ['Thể loại', 'kids = thiếu nhi · folk = dân ca · classical = cổ điển · holiday = lễ hội · exercise = bài tập đệm'],
  level: ['Mức', 'basic = Cơ bản · elementary = Sơ cấp · intermediate = Trung cấp (không phải Cơ bản = gói Pro)'],
  tempo: ['Tốc độ (BPM nốt đen)'],
  meter_beats: ['Số phách mỗi ô (tử số nhịp)'],
  meter_unit: ['Mẫu số nhịp (2, 4 hoặc 8)'],
  fifths: ['Hoá biểu', 'Số dấu thăng (+) / giáng (−)'],
  rh: ['Tay phải', 'vd: E4q@3 D4q@2 C4h@1 | … — cú pháp trong content/README.md'],
  lh: ['Tay trái', 'Bỏ trống = app sinh đệm từ hợp âm'],
  chords: ['Hợp âm theo ô nhịp', 'vd: C | F C | G7 | C'],
  lyrics: ['Lời theo ô nhịp', 'vd: Twin- kle twin- kle | lit- tle star — chỉ lời nguyên ngữ phạm vi công cộng'],
  pattern: ['Kiểu đệm chính', 'root, block, bass-chord, waltz, waltz-arp, broken, arp, alberti, pop, slowrock'],
  vi: ['Tiếng Việt'],
  en: ['English'],
  body_vi: ['Nội dung (tiếng Việt)'],
  body_en: ['Nội dung (English)'],
  diagram: ['Sơ đồ (JSON)'],
  step: ['Mã bài tập / bài hát'],
  mode: ['Chế độ', 'practice = luyện tập · challenge = thử thách 60 giây'],
  optional: ['Không bắt buộc'],
  note_vi: ['Lời dặn (tiếng Việt)'],
  note_en: ['Lời dặn (English)'],
};
const MAIN_FIELD = { course: 'title_vi', unit: 'title_vi', lesson: 'title_vi', song: 'title_vi', campaign: 'title', 'promo-code': 'code', pricing: 'price_month' };
const LIST_COLUMNS = {
  course: ['slug', 'title_vi'],
  unit: ['slug', 'title_vi', 'course', 'pro'],
  lesson: ['slug', 'title_vi', 'unit', 'review'],
  song: ['slug', 'title_vi', 'level', 'review'],
  campaign: ['slug', 'title', 'badge', 'action_type', 'target_plan'],
  'promo-code': ['code', 'kind', 'value', 'days', 'max_uses', 'expires_at'],
};

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));

/** Metadatas để ghi lại: chỉ các khoá Strapi nhận khi PUT (bản đọc về có thêm list.mainField…), kèm nhãn tiếng Việt. */
function labelled(metadatas) {
  const out = {};
  for (const [field, meta] of Object.entries(metadatas)) {
    const lab = LABELS[field];
    const edit = pick(meta.edit, ['label', 'description', 'placeholder', 'visible', 'editable', 'mainField']);
    const list = pick(meta.list, ['label', 'searchable', 'sortable']);
    out[field] = {
      edit: lab ? { ...edit, label: lab[0], ...(lab[1] ? { description: lab[1] } : {}) } : edit,
      list: lab ? { ...list, label: lab[0] } : list,
    };
  }
  return out;
}

const base = () => {
  const url = (process.env.STRAPI_URL ?? '').replace(/\/+$/, '');
  if (!url) throw new Error('cần STRAPI_URL');
  return url;
};

async function http(method, path, body, token) {
  const res = await fetch(base() + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(`${method} ${path} → ${res.status}: ${json?.error?.message ?? text}`);
    err.status = res.status;
    err.details = json?.error?.details;
    throw err;
  }
  return json;
}

const api = (method, path, body) => {
  const token = process.env.STRAPI_TOKEN;
  if (!token) throw new Error('cần STRAPI_TOKEN (API token full-access — chạy node scripts/cms.mjs cms:setup để tạo)');
  return http(method, path, body, token);
};

/** Mọi mục của một loại (REST giới hạn 100 mục / trang). */
async function all(plural, query = '') {
  const out = [];
  for (let page = 1; ; page++) {
    const r = await api('GET', `/api/${plural}?pagination[page]=${page}&pagination[pageSize]=100${query}`);
    out.push(...r.data);
    if (page >= r.meta.pagination.pageCount) return out;
  }
}

// ---------------------------------------------------------------- setup

export async function setup() {
  const email = process.env.STRAPI_ADMIN_EMAIL;
  const password = process.env.STRAPI_ADMIN_PASSWORD;
  if (!email || !password) throw new Error('cần STRAPI_ADMIN_EMAIL và STRAPI_ADMIN_PASSWORD (tài khoản quản trị Strapi)');
  const jwt = (await http('POST', '/admin/login', { email, password })).data.token;
  const admin = (method, path, body) => http(method, path, body, jwt);

  console.log('Strapi: vai trò & quyền…');
  const roles = (await admin('GET', '/admin/roles')).data;
  const ensureRole = async (name, description) => {
    const found = roles.find((r) => r.name === name);
    if (found) return found.id;
    console.log(`  + vai trò ${name}`);
    return (await admin('POST', '/admin/roles', { name, description })).data.id;
  };
  const editor = await ensureRole('PiEm · Biên tập', 'Soạn, duyệt và xuất bản mọi nội dung học');
  const teacher = await ensureRole('PiEm · Giáo viên', 'Soạn bài học / bài hát của mình, biên tập viên xuất bản');

  const perm = (type, action, conditions = []) => ({
    action: `plugin::content-manager.explorer.${action}`,
    subject: uid(type),
    properties: ['create', 'read', 'update'].includes(action) ? { fields: FIELDS[type] } : {},
    conditions,
  });
  // Biên tập: mọi loại (kể cả chiến dịch, mã khuyến mãi) trừ bảng giá (chỉ Super Admin); Giáo viên không thấy chiến dịch /
  // mã khuyến mãi / bảng giá.
  const editorPerms = Object.keys(TYPES)
    .filter((t) => !ADMIN_ONLY.includes(t))
    .flatMap((t) => ['create', 'read', 'update', 'delete', ...(PUBLISHABLE.includes(t) ? ['publish'] : [])].map((a) => perm(t, a)));
  // Trang "PiEm · Quản trị": Biên tập xem + kiểm duyệt link chia sẻ; cấp / thu Pro mặc định chỉ Super Admin (bật thêm
  // cho vai trò khác trong Settings → Roles → Plugins → piem-admin nếu cần).
  editorPerms.push(
    ...['read', 'moderate'].map((uid) => ({ action: `plugin::piem-admin.${uid}`, subject: null, properties: {}, conditions: [] })),
  );
  const mine = ['admin::is-creator'];
  const teacherPerms = [
    perm('course', 'read'),
    perm('unit', 'read'),
    ...['lesson', 'song'].flatMap((t) => [perm(t, 'read'), perm(t, 'create'), perm(t, 'update', mine), perm(t, 'delete', mine)]),
  ];
  await admin('PUT', `/admin/roles/${editor}/permissions`, { permissions: editorPerms });
  await admin('PUT', `/admin/roles/${teacher}/permissions`, { permissions: teacherPerms });

  console.log('Strapi: nhãn tiếng Việt cho màn hình soạn…');
  for (const t of Object.keys(TYPES)) {
    const conf = (await admin('GET', `/content-manager/content-types/${uid(t)}/configuration`)).data.contentType;
    await admin('PUT', `/content-manager/content-types/${uid(t)}/configuration`, {
      settings: { ...conf.settings, mainField: MAIN_FIELD[t], defaultSortBy: FIELDS[t].includes('sort') ? 'sort' : MAIN_FIELD[t], defaultSortOrder: 'ASC', pageSize: 50 },
      metadatas: labelled(conf.metadatas),
      layouts: { ...conf.layouts, list: LIST_COLUMNS[t] ?? conf.layouts.list },
    });
  }
  for (const c of ['lesson.objective', 'lesson.theory-card', 'lesson.activity']) {
    const conf = (await admin('GET', `/content-manager/components/${c}/configuration`)).data.component;
    await admin('PUT', `/content-manager/components/${c}/configuration`, {
      settings: { ...conf.settings, mainField: c === 'lesson.activity' ? 'step' : c === 'lesson.objective' ? 'vi' : 'title_vi' },
      metadatas: labelled(conf.metadatas),
      layouts: conf.layouts,
    });
  }

  // Webhook "Phát hành": Xuất bản / Gỡ xuất bản trong Strapi → dịch vụ cms-release (scripts/cms-release-hook.mjs) chạy
  // `cms.mjs release`. Chỉ đăng ký khi có CMS_RELEASE_HOOK_URL + CMS_RELEASE_HOOK_SECRET; chạy lại thì cập nhật.
  const hookUrl = process.env.CMS_RELEASE_HOOK_URL;
  const hookSecret = process.env.CMS_RELEASE_HOOK_SECRET;
  if (hookUrl && hookSecret) {
    const hooks = (await admin('GET', '/admin/webhooks')).data ?? [];
    const body = {
      name: 'PiEm · Phát hành',
      url: hookUrl,
      headers: { 'x-piem-hook': hookSecret },
      events: ['entry.publish', 'entry.unpublish', 'entry.delete'],
    };
    const old = hooks.find((h) => h.name === body.name);
    const unchanged =
      old &&
      old.url === body.url &&
      old.headers?.['x-piem-hook'] === hookSecret &&
      [...(old.events ?? [])].sort().join() === [...body.events].sort().join();
    if (unchanged) {
      console.log(`✓ webhook Phát hành → ${hookUrl} (không đổi)`);
    } else {
      try {
        if (old) await admin('PUT', `/admin/webhooks/${old.id}`, body);
        else await admin('POST', '/admin/webhooks', body);
        console.log(`✓ webhook Phát hành → ${hookUrl}`);
      } catch (e) {
        // Strapi 5 từ chối LƯU webhook tới địa chỉ nội bộ (vd http://cms-release:8790 trong mạng Docker), nhưng vẫn GỬI
        // tới webhook đã có. Không dừng setup: báo để sửa tay (hoặc dùng địa chỉ công khai của cms-release).
        if (e.status !== 400) throw e;
        console.warn(`! không lưu được webhook Phát hành (${e.message.split(': ').pop()}) — webhook cũ (nếu có) vẫn chạy`);
      }
    }
  } else {
    console.log('· bỏ qua webhook Phát hành (chưa đặt CMS_RELEASE_HOOK_URL / CMS_RELEASE_HOOK_SECRET)');
  }

  // API token full-access cho seed / pull (Strapi chỉ cho xem khoá lúc tạo / tạo lại).
  const tokens = (await admin('GET', '/admin/api-tokens')).data;
  // Đã có thì giữ (tạo lại = token cũ trong .env.cms hết hiệu lực) trừ khi chạy với --new-token.
  const old = tokens.find((t) => t.name === 'piem-cms');
  if (old && !process.argv.includes('--new-token')) {
    console.log('✓ Strapi sẵn sàng (giữ API token "piem-cms" hiện có; thêm --new-token để tạo lại)');
    return null;
  }
  const key = old
    ? (await admin('POST', `/admin/api-tokens/${old.id}/regenerate`)).data.accessKey
    : (await admin('POST', '/admin/api-tokens', { name: 'piem-cms', description: 'scripts/cms.mjs', type: 'full-access', lifespan: null })).data.accessKey;
  console.log(`✓ Strapi sẵn sàng. Đặt vào .env.cms:  STRAPI_TOKEN=${key}`);
  return key;
}

// ---------------------------------------------------------------- content/ ⇄ Strapi

const flat = (b, l) => ({ [`${b}_vi`]: l?.vi ?? null, [`${b}_en`]: l?.en ?? null });
const pairOf = (row, b) => {
  const vi = row[`${b}_vi`];
  if (vi == null || vi === '') return undefined;
  return { vi, en: row[`${b}_en`] ?? '' };
};
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const bySort = (a, b) => (a.sort ?? 0) - (b.sort ?? 0) || String(a.slug).localeCompare(String(b.slug));

async function upsert(type, rows, publish) {
  const plural = TYPES[type];
  const status = publish ? '?status=published' : '';
  const have = new Map((await all(plural, publish ? '&status=draft' : '')).map((r) => [r.slug, r.documentId]));
  const ids = new Map();
  let created = 0;
  for (const row of rows) {
    const doc = have.get(row.slug);
    const r = doc ? await api('PUT', `/api/${plural}/${doc}${status}`, { data: row }) : await api('POST', `/api/${plural}${status}`, { data: row });
    if (!doc) created++;
    ids.set(row.slug, r.data.documentId);
  }
  console.log(`  ${plural}: ${created} mới, ${rows.length - created} cập nhật`);
  return ids;
}

export async function seed(src) {
  console.log('Strapi: nạp content/…');
  const courses = await upsert(
    'course',
    src.courses.map((c, i) => ({ slug: c.id, sort: (i + 1) * 10, ...flat('title', c.title), ...flat('tagline', c.tagline), ...flat('description', c.description), sequential: c.sequential })),
    false,
  );
  const units = await upsert(
    'unit',
    src.courses.flatMap((c) =>
      c.units.map((u, i) => ({ slug: u.id, course: courses.get(c.id), sort: (i + 1) * 10, ...flat('title', u.title), ...flat('goal', u.goal), ...flat('outcome', u.outcome), pro: !!u.pro })),
    ),
    false,
  );
  await upsert(
    'lesson',
    src.courses.flatMap((c) =>
      c.units.flatMap((u) =>
        u.lessons.map((ls, i) => ({
          slug: ls.id,
          unit: units.get(u.id),
          sort: (i + 1) * 10,
          ...flat('title', ls.title),
          ...flat('summary', ls.summary),
          minutes: ls.minutes,
          ...flat('skill', ls.skill),
          ...flat('tip', ls.tip),
          objectives: ls.objectives.map((o) => ({ vi: o.vi, en: o.en })),
          theory: ls.theory.map((c) => ({ title_vi: c.title.vi, title_en: c.title.en, body_vi: c.body.vi, body_en: c.body.en, diagram: c.diagram ?? null })),
          activities: ls.activities.map((a) => ({ step: a.step, mode: a.mode ?? null, optional: !!a.optional, note_vi: a.note?.vi ?? null, note_en: a.note?.en ?? null })),
        })),
      ),
    ),
    true,
  );
  await upsert(
    'song',
    src.songs.map((s) => ({
      slug: s.id,
      sort: s.sort ?? null,
      ...flat('title', s.title),
      ...flat('origin', s.origin),
      genre: s.genre,
      level: s.level,
      tempo: s.tempo,
      meter_beats: s.meter[0],
      meter_unit: s.meter[1],
      fifths: s.fifths ?? 0,
      rh: s.rh,
      lh: s.lh ?? null,
      chords: s.chords ?? null,
      lyrics: s.lyrics ?? null,
      pattern: s.pattern ?? null,
      pro: !!s.pro,
    })),
    true,
  );
  if (src.campaigns && src.campaigns.length > 0) {
    await upsert(
      'campaign',
      src.campaigns.map((c) => ({
        slug: c.id,
        title: c.title,
        badge: c.badge ?? null,
        banner_url: c.bannerUrl ?? null,
        content: c.content,
        action_type: c.actionType || 'upgrade',
        action_label: c.actionLabel ?? null,
        action_url: c.actionUrl ?? null,
        promo_code: c.promoCode ?? null,
        target_plan: c.targetPlan || 'free_only',
        priority: c.priority ?? 10,
        start_at: c.startAt ? new Date(c.startAt).toISOString() : null,
        end_at: c.endAt ? new Date(c.endAt).toISOString() : null,
      })),
      true,
    );
  }
  console.log('✓ đã nạp');
}

/** Kéo nội dung ĐÃ XUẤT BẢN về dạng nguồn (như content/). Chương không còn bài nào đã xuất bản thì bỏ. */
export async function pull() {
  const [courses, units, lessons, songs, campaigns, promoCodes] = await Promise.all([
    all('courses'),
    all('units', '&populate[course][fields][0]=slug'),
    all('lessons', '&status=published&populate[unit][fields][0]=slug&populate[objectives]=true&populate[theory]=true&populate[activities]=true'),
    all('songs', '&status=published'),
    all('campaigns', '&status=published').catch(() => []),
    // Mã khuyến mãi: chỉ gửi lên máy chủ trong bản phát hành, không ghi vào content/ (mã là bí mật).
    all('promo-codes', '&status=published'),
  ]);
  // Bảng giá (single type): chưa xuất bản (404) → không gửi, máy chủ giữ giá đang dùng.
  const pricing = await api('GET', '/api/pricing?status=published').then(
    (r) => r?.data ?? null,
    (e) => {
      if (e.status === 404) return null;
      throw e;
    },
  );
  const src = {
    courses: courses.sort(bySort).map((c) => ({
      id: c.slug,
      title: pairOf(c, 'title'),
      tagline: pairOf(c, 'tagline'),
      description: pairOf(c, 'description'),
      sequential: !!c.sequential,
      units: units
        .filter((u) => u.course?.slug === c.slug)
        .sort(bySort)
        .map((u) =>
          clean({
            id: u.slug,
            title: pairOf(u, 'title'),
            goal: pairOf(u, 'goal'),
            outcome: pairOf(u, 'outcome'),
            pro: u.pro ? true : undefined,
            lessons: lessons
              .filter((l) => l.unit?.slug === u.slug)
              .sort(bySort)
              .map((l) =>
                clean({
                  id: l.slug,
                  title: pairOf(l, 'title'),
                  summary: pairOf(l, 'summary'),
                  minutes: l.minutes,
                  objectives: (l.objectives ?? []).map((o) => ({ vi: o.vi ?? '', en: o.en ?? '' })),
                  skill: pairOf(l, 'skill'),
                  tip: pairOf(l, 'tip'),
                  theory: (l.theory ?? []).map((t) =>
                    clean({ title: { vi: t.title_vi ?? '', en: t.title_en ?? '' }, body: { vi: t.body_vi ?? '', en: t.body_en ?? '' }, diagram: t.diagram ?? undefined }),
                  ),
                  activities: (l.activities ?? []).map((a) =>
                    clean({
                      step: (a.step ?? '').trim(),
                      mode: a.mode || undefined,
                      optional: a.optional ? true : undefined,
                      note: a.note_vi ? { vi: a.note_vi, en: a.note_en ?? '' } : undefined,
                    }),
                  ),
                }),
              ),
          }),
        )
        .filter((u) => u.lessons.length > 0),
    })),
    songs: songs.sort(bySort).map((s) =>
      clean({
        id: s.slug,
        sort: s.sort ?? undefined,
        title: pairOf(s, 'title'),
        origin: pairOf(s, 'origin'),
        genre: s.genre,
        level: s.level,
        tempo: s.tempo,
        meter: [s.meter_beats, s.meter_unit],
        fifths: s.fifths || undefined,
        rh: (s.rh ?? '').trim(),
        lh: s.lh?.trim() || undefined,
        chords: s.chords?.trim() || undefined,
        lyrics: s.lyrics?.trim() || undefined,
        pattern: s.pattern || undefined,
        pro: s.pro ? true : undefined,
      }),
    ),
    campaigns: (campaigns ?? []).sort(bySort).map((c) =>
      clean({
        id: c.slug,
        title: c.title,
        badge: c.badge || undefined,
        bannerUrl: c.banner_url || undefined,
        content: c.content,
        actionType: c.action_type || 'upgrade',
        actionLabel: c.action_label || undefined,
        actionUrl: c.action_url || undefined,
        promoCode: c.promo_code || undefined,
        targetPlan: c.target_plan || 'free_only',
        priority: c.priority ?? 10,
        startAt: c.start_at ? new Date(c.start_at).getTime() : Date.now(),
        endAt: c.end_at ? new Date(c.end_at).getTime() : Date.now() + 30 * 86400000,
        active: true,
      }),
    ),
  };
  src.promoCodes = promoCodes.map((m) =>
    clean({
      code: String(m.code ?? '').trim().toUpperCase(),
      plan: m.plan || 'pro',
      kind: m.kind || 'days',
      days: m.days ?? undefined,
      value: m.value ?? undefined,
      // "pro_month, pro_year" → ['pro_month', 'pro_year']; trống = mọi gói. Máy chủ kiểm tra tên gói.
      plans: String(m.plans ?? '')
        .split(/[\s,;]+/)
        .filter(Boolean),
      firstPurchaseOnly: m.first_purchase_only ? true : undefined,
      maxUses: m.max_uses ?? 0,
      startsAt: m.starts_at ? new Date(m.starts_at).getTime() : undefined,
      expiresAt: m.expires_at ? new Date(m.expires_at).getTime() : undefined,
    }),
  );
  if (pricing)
    src.prices = clean({
      proMonth: pricing.price_month,
      proYear: pricing.price_year,
      proLifetime: pricing.price_lifetime,
      // Flash sale (tuỳ chọn) — máy chủ kiểm tra (% 1–90, giá sale thấp hơn giá thường, bắt đầu trước kết thúc).
      salePercent: pricing.sale_percent ?? undefined,
      saleMonth: pricing.sale_price_month ?? undefined,
      saleYear: pricing.sale_price_year ?? undefined,
      saleLifetime: pricing.sale_price_lifetime ?? undefined,
      saleStartsAt: pricing.sale_starts_at ? new Date(pricing.sale_starts_at).getTime() : undefined,
      saleEndsAt: pricing.sale_ends_at ? new Date(pricing.sale_ends_at).getTime() : undefined,
      saleLabel: pricing.sale_label?.trim() || undefined,
    });
  const n = src.courses.reduce((a, c) => a + c.units.reduce((b, u) => b + u.lessons.length, 0), 0);
  console.log(
    `Strapi: ${src.courses.length} khoá, ${n} bài học, ${src.songs.length} bài hát, ${src.campaigns.length} chiến dịch, ${src.promoCodes.length} mã khuyến mãi đã xuất bản` +
      (src.prices ? `, bảng giá ${src.prices.proMonth} / ${src.prices.proYear} / ${src.prices.proLifetime} đ` : ', chưa xuất bản bảng giá'),
  );
  return src;
}
