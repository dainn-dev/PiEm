'use strict';
// Phần máy chủ của plugin "PiEm · Quản trị": đăng ký quyền (gán theo vai trò trong Settings → Roles), các route admin
// (Strapi kiểm phiên quản trị + quyền) chuyển tiếp tới API admin của piem-server bằng token dịch vụ.
//
// Biến môi trường của CMS: PIEM_SERVER (vd http://server:8787), PIEM_ADMIN_TOKEN (cùng giá trị với piem-server).

const PLUGIN = 'piem-admin';
const sync = require('./sync');

/** Quyền: xem (thống kê, người dùng, báo cáo, nhật ký) · cấp / thu Pro · kiểm duyệt (bỏ qua báo cáo, gỡ link). */
const ACTIONS = [
  { section: 'plugins', displayName: 'Xem quản trị PiEm', uid: 'read', pluginName: PLUGIN },
  { section: 'plugins', displayName: 'Cấp / thu hồi Pro', uid: 'grant', pluginName: PLUGIN },
  { section: 'plugins', displayName: 'Kiểm duyệt link chia sẻ', uid: 'moderate', pluginName: PLUGIN },
];

const policy = (uid) => ({
  policies: ['admin::isAuthenticatedAdmin', { name: 'admin::hasPermissions', config: { actions: [`plugin::${PLUGIN}.${uid}`] } }],
});

const routes = {
  admin: {
    type: 'admin',
    routes: [
      { method: 'GET', path: '/stats', handler: 'admin.stats', config: policy('read') },
      { method: 'GET', path: '/users', handler: 'admin.users', config: policy('read') },
      { method: 'POST', path: '/grant', handler: 'admin.grant', config: policy('grant') },
      { method: 'GET', path: '/reports', handler: 'admin.reports', config: policy('read') },
      { method: 'POST', path: '/reports/:id/dismiss', handler: 'admin.dismiss', config: policy('moderate') },
      { method: 'DELETE', path: '/shares/:code', handler: 'admin.removeShare', config: policy('moderate') },
      { method: 'GET', path: '/logs', handler: 'admin.logs', config: policy('read') },
    ],
  },
  // piem-server đẩy Khách hàng / Đơn hàng sang (POST /api/piem-admin/sync, Bearer PIEM_ADMIN_TOKEN — xem sync.js).
  'content-api': {
    type: 'content-api',
    routes: [{ method: 'POST', path: '/sync', handler: 'sync.receive', config: { auth: false, policies: [] } }],
  },
};

const server = () => (process.env.PIEM_SERVER || 'http://127.0.0.1:8787').replace(/\/+$/, '');

/** Gọi API admin của piem-server, trả nguyên kết quả cho trang quản trị. Lỗi xác thực phía PiEm → 502 (401 sẽ làm
 *  trang quản trị Strapi tưởng phiên của mình hết hạn và đăng xuất). */
async function forward(ctx, method, path, body) {
  const token = process.env.PIEM_ADMIN_TOKEN;
  if (!token) {
    ctx.status = 503;
    ctx.body = { error: { status: 503, message: 'CMS chưa đặt PIEM_ADMIN_TOKEN (cùng giá trị với piem-server)' } };
    return;
  }
  let res;
  try {
    res = await fetch(server() + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'X-PiEm-Actor': ctx.state.user?.email ?? '',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    ctx.status = 502;
    ctx.body = { error: { status: 502, message: `Không gọi được máy chủ PiEm (${server()}): ${e.message}` } };
    return;
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const status = res.status === 401 || res.status === 403 ? 502 : res.status;
    const hint = res.status === 401 || res.status === 403 ? ' — kiểm tra PIEM_ADMIN_TOKEN hai bên khớp nhau' : '';
    ctx.status = status;
    ctx.body = { error: { status, message: `${data?.error ?? `Máy chủ PiEm trả ${res.status}`}${hint}` } };
    return;
  }
  ctx.status = 200;
  ctx.body = data ?? { ok: true };
}

const enc = encodeURIComponent;

const controllers = {
  admin: () => ({
    stats: (ctx) => forward(ctx, 'GET', '/api/admin/stats'),
    users: (ctx) => {
      const q = String(ctx.query.q ?? '').trim().slice(0, 100);
      return forward(ctx, 'GET', `/api/admin/users${q ? `?query=${enc(q)}` : ''}`);
    },
    grant: (ctx) => {
      const { email, plan, days } = ctx.request.body ?? {};
      if (typeof email !== 'string' || !email.includes('@')) return ctx.badRequest('Email không hợp lệ');
      if (plan !== 'pro' && plan !== 'free') return ctx.badRequest('Gói phải là pro hoặc free');
      const d = days === null || days === undefined || days === '' ? undefined : Number(days);
      if (d !== undefined && !(Number.isInteger(d) && d >= 1 && d <= 3650)) return ctx.badRequest('Số ngày phải từ 1 tới 3650 (bỏ trống = không hết hạn)');
      return forward(ctx, 'POST', '/api/admin/grant', { email: email.trim(), plan, ...(plan === 'pro' && d ? { days: d } : {}) });
    },
    reports: (ctx) => forward(ctx, 'GET', '/api/admin/reports'),
    dismiss: (ctx) => forward(ctx, 'POST', `/api/admin/reports/${enc(ctx.params.id)}/dismiss`),
    removeShare: (ctx) => forward(ctx, 'DELETE', `/api/admin/shares/${enc(ctx.params.code)}`),
    logs: (ctx) => forward(ctx, 'GET', '/api/admin/logs'),
  }),
  sync: sync.controller,
};

module.exports = {
  async register({ strapi }) {
    await strapi.service('admin::permission').actionProvider.registerMany(ACTIONS);
    sync.registerGuard(strapi);
  },
  routes,
  controllers,
};
