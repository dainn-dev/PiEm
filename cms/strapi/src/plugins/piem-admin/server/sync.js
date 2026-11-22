'use strict';
// Đồng bộ Khách hàng / Đơn hàng từ piem-server (xem apps/server/src/account/cms_sync.rs).
//
// - `POST /api/piem-admin/sync` (content-api, không dùng phiên Strapi): piem-server gửi `{ users, orders }` với
//   `Authorization: Bearer <PIEM_ADMIN_TOKEN>`; ghi bằng Document Service trong ngữ cảnh "đồng bộ".
// - Middleware Document Service: ngoài ngữ cảnh đồng bộ, Khách hàng là chỉ đọc; Đơn hàng chỉ được đổi sang "refunded"
//   (gọi `POST /api/admin/orders/{code}/refund` của piem-server trước — lỗi thì không lưu) và sửa ghi chú hoàn tiền.

const { AsyncLocalStorage } = require('node:async_hooks');
const { timingSafeEqual } = require('node:crypto');
const { errors } = require('@strapi/utils');

const CUSTOMER = 'api::customer.customer';
const ORDER = 'api::order.order';
const WRITE_ACTIONS = new Set(['create', 'update', 'delete', 'publish', 'unpublish', 'discardDraft', 'clone']);
const syncing = new AsyncLocalStorage();

const iso = (ms) => (ms === null || ms === undefined ? null : new Date(Number(ms)).toISOString());
const server = () => (process.env.PIEM_SERVER || 'http://127.0.0.1:8787').replace(/\/+$/, '');

function tokenOk(header) {
  const want = process.env.PIEM_ADMIN_TOKEN;
  const m = /^Bearer\s+(.+)$/i.exec(String(header ?? ''));
  if (!want || !m) return false;
  const a = Buffer.from(m[1]);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function upsertCustomer(strapi, u) {
  const C = strapi.documents(CUSTOMER);
  const existing = await C.findFirst({ filters: { piem_id: u.piemId }, fields: ['id'] });
  if (u.deleted) {
    if (existing) await C.delete({ documentId: existing.documentId });
    return;
  }
  const data = {
    piem_id: u.piemId,
    email: u.email,
    name: u.name ?? null,
    plan: ['free', 'trial', 'pro'].includes(u.plan) ? u.plan : 'free',
    pro_expires: iso(u.proExpires),
    plan_source: u.planSource ?? null,
    trial_used: !!u.trialUsed,
    has_password: !!u.hasPassword,
    google: !!u.google,
    registered_at: iso(u.created),
  };
  const doc = existing
    ? await C.update({ documentId: existing.documentId, data })
    : await C.create({ data });
  // Đơn đã tới trước khách hàng (lượt đồng bộ trước lỗi giữa chừng) → nối lại.
  const O = strapi.documents(ORDER);
  const orphans = await O.findMany({ filters: { piem_user_id: u.piemId, customer: { id: { $null: true } } }, fields: ['id'] });
  for (const o of orphans) await O.update({ documentId: o.documentId, data: { customer: doc.documentId } });
}

async function upsertOrder(strapi, o) {
  const O = strapi.documents(ORDER);
  const existing = await O.findFirst({ filters: { order_code: String(o.orderCode) }, fields: ['id'] });
  let customer = null;
  if (o.piemUserId) {
    const c = await strapi.documents(CUSTOMER).findFirst({ filters: { piem_id: o.piemUserId }, fields: ['id'] });
    customer = c?.documentId ?? null;
  }
  const data = {
    order_code: String(o.orderCode),
    status: ['pending', 'paid', 'cancelled', 'refunded'].includes(o.status) ? o.status : 'pending',
    plan: ['pro_month', 'pro_year', 'pro_lifetime'].includes(o.plan) ? o.plan : null,
    amount: o.amount,
    currency: o.currency ?? 'VND',
    email: o.email ?? null,
    customer,
    piem_user_id: o.piemUserId ?? null,
    ordered_at: iso(o.created),
    paid_at: iso(o.paidAt),
    refunded_at: iso(o.refundedAt),
    refund_note: o.refundNote ?? null,
    provider: o.provider ?? null,
    provider_order_id: o.providerOrderId ?? null,
  };
  if (existing) await O.update({ documentId: existing.documentId, data });
  else await O.create({ data });
}

/** Controller `sync.receive`. */
const controller = ({ strapi }) => ({
  async receive(ctx) {
    if (!tokenOk(ctx.request.header.authorization)) {
      ctx.status = 401;
      ctx.body = { error: 'missing or invalid token' };
      return;
    }
    const { users = [], orders = [] } = ctx.request.body ?? {};
    if (!Array.isArray(users) || !Array.isArray(orders)) return ctx.badRequest('users / orders must be arrays');
    await syncing.run(true, async () => {
      for (const u of users) if (u && typeof u.piemId === 'string') await upsertCustomer(strapi, u);
      for (const o of orders) if (o && o.orderCode !== undefined) await upsertOrder(strapi, o);
    });
    ctx.body = { ok: true, users: users.length, orders: orders.length };
  },
});

async function refundOnServer(code, note, actor) {
  const token = process.env.PIEM_ADMIN_TOKEN;
  if (!token) throw new errors.ApplicationError('CMS is missing PIEM_ADMIN_TOKEN — cannot refund');
  let res;
  try {
    res = await fetch(`${server()}/api/admin/orders/${encodeURIComponent(code)}/refund`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'X-PiEm-Actor': actor ?? '', 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: note ?? null }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new errors.ApplicationError(`Cannot reach the PiEm server: ${e.message}`);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new errors.ApplicationError(`The PiEm server rejected the refund (HTTP ${res.status}${data?.error ? `: ${data.error}` : ''})`);
  }
}

/** Đăng ký middleware chặn sửa tay (gọi trong `register`). */
function registerGuard(strapi) {
  strapi.documents.use(async (context, next) => {
    const { uid, action, params } = context;
    if ((uid !== CUSTOMER && uid !== ORDER) || !WRITE_ACTIONS.has(action) || syncing.getStore()) return next();
    if (uid === CUSTOMER || action !== 'update') {
      throw new errors.ApplicationError(
        'This data is synced automatically from the PiEm server. You can only mark an order as refunded (status = refunded) and edit its refund note.',
      );
    }
    const current = await strapi.documents(ORDER).findOne({ documentId: params.documentId });
    if (!current) return next();
    const data = params.data ?? {};
    const note = typeof data.refund_note === 'string' ? data.refund_note : current.refund_note;
    const wantRefund = data.status === 'refunded' && current.status !== 'refunded';
    if (data.status && data.status !== current.status && !wantRefund) {
      throw new errors.ApplicationError('The only allowed status change is to "refunded".');
    }
    if (wantRefund) {
      if (current.status !== 'paid') throw new errors.ApplicationError('Only paid orders can be refunded.');
      const actor = strapi.requestContext?.get?.()?.state?.user?.email;
      await refundOnServer(current.order_code, note, actor);
    }
    // Giữ nguyên mọi trường khác (đồng bộ từ máy chủ ghi đè).
    context.params = { ...params, data: { refund_note: note ?? null, status: wantRefund ? 'refunded' : current.status } };
    return next();
  });
}

module.exports = { controller, registerGuard };
