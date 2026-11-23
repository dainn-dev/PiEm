'use strict';
// Phần máy chủ của plugin "PiEm · Quản trị": đăng ký quyền (gán theo vai trò trong Settings → Roles), các route admin
// (Strapi kiểm phiên quản trị + quyền) chuyển tiếp tới API admin của piem-server bằng token dịch vụ.
//
// Biến môi trường của CMS: PIEM_SERVER (vd http://server:8787), PIEM_ADMIN_TOKEN (cùng giá trị với piem-server).

const PLUGIN = 'piem-admin';
const sync = require('./sync');

/** Quyền: xem (thống kê, người dùng, báo cáo, nhật ký, tin đã gửi) · cấp / thu Pro · kiểm duyệt (bỏ qua báo cáo, gỡ
 *  link) · gửi / thu hồi thông báo tới người dùng app. */
const ACTIONS = [
  { section: 'plugins', displayName: 'View PiEm admin', uid: 'read', pluginName: PLUGIN },
  { section: 'plugins', displayName: 'Grant / revoke Pro', uid: 'grant', pluginName: PLUGIN },
  { section: 'plugins', displayName: 'Moderate share links', uid: 'moderate', pluginName: PLUGIN },
  { section: 'plugins', displayName: 'Send notifications', uid: 'notify', pluginName: PLUGIN },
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
      { method: 'GET', path: '/broadcasts', handler: 'admin.broadcasts', config: policy('read') },
      { method: 'POST', path: '/broadcasts', handler: 'admin.createBroadcast', config: policy('notify') },
      { method: 'POST', path: '/broadcasts/audience-count', handler: 'admin.audienceCount', config: policy('notify') },
      { method: 'POST', path: '/broadcasts/test', handler: 'admin.testBroadcast', config: policy('notify') },
      { method: 'POST', path: '/broadcasts/:id/cancel', handler: 'admin.cancelBroadcast', config: policy('notify') },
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
    ctx.body = { error: { status: 503, message: 'CMS is missing PIEM_ADMIN_TOKEN (must match piem-server)' } };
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
    ctx.body = { error: { status: 502, message: `Cannot reach the PiEm server (${server()}): ${e.message}` } };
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
    const hint = res.status === 401 || res.status === 403 ? ' — check that PIEM_ADMIN_TOKEN matches on both sides' : '';
    ctx.status = status;
    ctx.body = { error: { status, message: `${data?.error ?? `PiEm server returned ${res.status}`}${hint}` } };
    return;
  }
  ctx.status = 200;
  ctx.body = data ?? { ok: true };
}

const enc = encodeURIComponent;

/** Chỉ chuyển các trường của một tin (máy chủ PiEm kiểm tra chi tiết và trả lỗi rõ ràng). */
const BROADCAST_FIELDS = ['kind', 'titleVi', 'bodyVi', 'titleEn', 'bodyEn', 'imageUrl', 'action', 'audience', 'sendAt', 'expiresAt'];
function broadcastBody(ctx) {
  const b = ctx.request.body ?? {};
  return Object.fromEntries(BROADCAST_FIELDS.filter((k) => b[k] !== undefined && b[k] !== null && b[k] !== '').map((k) => [k, b[k]]));
}

const controllers = {
  admin: () => ({
    stats: (ctx) => forward(ctx, 'GET', '/api/admin/stats'),
    users: (ctx) => {
      const q = String(ctx.query.q ?? '').trim().slice(0, 100);
      return forward(ctx, 'GET', `/api/admin/users${q ? `?query=${enc(q)}` : ''}`);
    },
    grant: (ctx) => {
      const { email, plan, days } = ctx.request.body ?? {};
      if (typeof email !== 'string' || !email.includes('@')) return ctx.badRequest('Invalid email');
      if (plan !== 'pro' && plan !== 'free') return ctx.badRequest('Plan must be pro or free');
      const d = days === null || days === undefined || days === '' ? undefined : Number(days);
      if (d !== undefined && !(Number.isInteger(d) && d >= 1 && d <= 3650)) return ctx.badRequest('Days must be 1–3650 (empty = no expiry)');
      return forward(ctx, 'POST', '/api/admin/grant', { email: email.trim(), plan, ...(plan === 'pro' && d ? { days: d } : {}) });
    },
    reports: (ctx) => forward(ctx, 'GET', '/api/admin/reports'),
    dismiss: (ctx) => forward(ctx, 'POST', `/api/admin/reports/${enc(ctx.params.id)}/dismiss`),
    removeShare: (ctx) => forward(ctx, 'DELETE', `/api/admin/shares/${enc(ctx.params.code)}`),
    logs: (ctx) => forward(ctx, 'GET', '/api/admin/logs'),
    broadcasts: (ctx) => forward(ctx, 'GET', '/api/admin/broadcasts'),
    createBroadcast: (ctx) => forward(ctx, 'POST', '/api/admin/broadcasts', broadcastBody(ctx)),
    audienceCount: (ctx) => forward(ctx, 'POST', '/api/admin/broadcasts/audience-count', { audience: ctx.request.body?.audience ?? {} }),
    testBroadcast: (ctx) => forward(ctx, 'POST', '/api/admin/broadcasts/test', broadcastBody(ctx)),
    cancelBroadcast: (ctx) => forward(ctx, 'POST', `/api/admin/broadcasts/${enc(ctx.params.id)}/cancel`, {}),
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
