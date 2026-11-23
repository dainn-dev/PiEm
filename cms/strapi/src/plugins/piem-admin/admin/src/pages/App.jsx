// Trang "PiEm · Quản trị" trong Strapi: Tổng quan · Người dùng (tìm, cấp / thu Pro) · Thông báo (gửi tin tới người dùng
// app) · Báo cáo vi phạm · Nhật ký.
// Dữ liệu lấy qua route admin của plugin (/piem-admin/*), plugin chuyển tiếp tới API admin của piem-server.
import { useCallback, useEffect, useState } from 'react';
import { Layouts, Page, useFetchClient, useNotification, useRBAC } from '@strapi/strapi/admin';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Flex,
  Loader,
  SingleSelect,
  SingleSelectOption,
  Table,
  Tabs,
  Tbody,
  Td,
  TextInput,
  Textarea,
  Th,
  Thead,
  Tr,
  Typography,
} from '@strapi/design-system';

const BASE = '/piem-admin';
const perm = (uid) => [{ action: `plugin::piem-admin.${uid}`, subject: null }];
const PERMS = { grant: perm('grant'), moderate: perm('moderate'), notify: perm('notify') };

const fmtDate = (ms) => (ms ? new Date(ms).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtDay = (ms) => (ms ? new Date(ms).toLocaleDateString('en-GB') : '—');
const fmtInt = (n) => Number(n ?? 0).toLocaleString('en-US');
const errText = (e) => e?.response?.data?.error?.message ?? e?.message ?? String(e);

/** Gọi API, giữ trạng thái tải / lỗi; `reload()` để tải lại. */
function useApi(path) {
  const { get } = useFetchClient();
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    get(`${BASE}${path}`)
      .then((r) => live && setState({ data: r.data, error: null, loading: false }))
      .catch((e) => live && setState({ data: null, error: errText(e), loading: false }));
    return () => {
      live = false;
    };
  }, [get, path, n]);
  return { ...state, reload: useCallback(() => setN((x) => x + 1), []) };
}

function Status({ error, loading }) {
  if (loading) return <Loader small>Loading…</Loader>;
  if (error)
    return (
      <Typography textColor="danger600" tag="p">
        {error}
      </Typography>
    );
  return null;
}

// ----------------------------------------------------------------------------------------------------- Tổng quan

function Stat({ label, value }) {
  return (
    <Box padding={5} background="neutral0" hasRadius shadow="tableShadow" style={{ minWidth: 180 }}>
      <Typography variant="sigma" textColor="neutral600">
        {label}
      </Typography>
      <Box paddingTop={2}>
        <Typography variant="alpha">{value}</Typography>
      </Box>
    </Box>
  );
}

function Overview() {
  const { data, error, loading } = useApi('/stats');
  return (
    <Box paddingTop={4}>
      <Status error={error} loading={loading} />
      {data && (
        <Flex gap={4} wrap="wrap">
          <Stat label="Users" value={fmtInt(data.totalUsers)} />
          <Stat label="Active Pro / trial" value={fmtInt(data.activeProUsers)} />
          <Stat label="Compositions" value={fmtInt(data.totalPieces)} />
          <Stat label="Paid orders" value={fmtInt(data.totalOrders)} />
          <Stat label="Revenue" value={`${fmtInt(data.totalRevenue)} VND`} />
        </Flex>
      )}
    </Box>
  );
}

// ----------------------------------------------------------------------------------------------------- Người dùng

function GrantForm({ email, setEmail, onDone }) {
  const { post } = useFetchClient();
  const { toggleNotification } = useNotification();
  const [plan, setPlan] = useState('pro');
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await post(`${BASE}/grant`, { email, plan, days: days === '' ? undefined : Number(days) });
      toggleNotification({ type: 'success', message: 'Plan updated' });
      onDone();
    } catch (e) {
      toggleNotification({ type: 'danger', message: errText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box padding={4} background="neutral0" hasRadius shadow="tableShadow">
      <Typography variant="delta" tag="h3">
        Grant / revoke plan
      </Typography>
      <Flex gap={3} paddingTop={3} alignItems="flex-end" wrap="wrap">
        <Box style={{ flex: '2 1 240px' }}>
          <TextInput aria-label="Email" placeholder="email@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Box>
        <Box style={{ flex: '1 1 140px' }}>
          <SingleSelect aria-label="Plan" value={plan} onChange={(v) => setPlan(String(v))}>
            <SingleSelectOption value="pro">Pro</SingleSelectOption>
            <SingleSelectOption value="free">Back to Free</SingleSelectOption>
          </SingleSelect>
        </Box>
        {plan === 'pro' && (
          <Box style={{ flex: '1 1 160px' }}>
            <TextInput
              aria-label="Days"
              placeholder="Days (empty = no expiry)"
              value={days}
              onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, ''))}
            />
          </Box>
        )}
        <Button onClick={submit} loading={busy} disabled={!email.includes('@')}>
          Apply
        </Button>
      </Flex>
    </Box>
  );
}

function Users({ canGrant }) {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [email, setEmail] = useState('');
  const { data, error, loading, reload } = useApi(`/users${search ? `?q=${encodeURIComponent(search)}` : ''}`);
  return (
    <Flex direction="column" alignItems="stretch" gap={4} paddingTop={4}>
      <Flex gap={3}>
        <Box style={{ flex: 1 }}>
          <TextInput
            aria-label="Search users"
            placeholder="Search by email or name"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && setSearch(q.trim())}
          />
        </Box>
        <Button variant="secondary" onClick={() => setSearch(q.trim())}>
          Search
        </Button>
      </Flex>
      {canGrant && <GrantForm email={email} setEmail={setEmail} onDone={reload} />}
      <Status error={error} loading={loading} />
      {data && (
        <Table colCount={canGrant ? 6 : 5} rowCount={data.length + 1}>
          <Thead>
            <Tr>
              <Th>
                <Typography variant="sigma">Email</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Name</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Plan</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Expires</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Created</Typography>
              </Th>
              {canGrant && <Th />}
            </Tr>
          </Thead>
          <Tbody>
            {data.map((u) => (
              <Tr key={u.id}>
                <Td>
                  <Typography>{u.email}</Typography>
                </Td>
                <Td>
                  <Typography>{u.name ?? '—'}</Typography>
                </Td>
                <Td>
                  <Badge active={u.plan !== 'free'}>{u.plan}</Badge>
                </Td>
                <Td>
                  <Typography>{u.plan === 'free' ? '—' : u.expires ? fmtDay(u.expires) : 'never'}</Typography>
                </Td>
                <Td>
                  <Typography>{fmtDay(u.created)}</Typography>
                </Td>
                {canGrant && (
                  <Td>
                    <Button variant="tertiary" size="S" onClick={() => setEmail(u.email)}>
                      Select
                    </Button>
                  </Td>
                )}
              </Tr>
            ))}
          </Tbody>
        </Table>
      )}
      {data && data.length === 0 && <Typography textColor="neutral600">No matching users.</Typography>}
    </Flex>
  );
}

// ----------------------------------------------------------------------------------------------------- Báo cáo

const REASONS = { copyright: 'Copyright', spam: 'Spam', inappropriate: 'Inappropriate', other: 'Other' };

function Reports({ canModerate }) {
  const { post, del } = useFetchClient();
  const { toggleNotification } = useNotification();
  const { data, error, loading, reload } = useApi('/reports');
  const act = async (fn, ok) => {
    try {
      await fn();
      toggleNotification({ type: 'success', message: ok });
      reload();
    } catch (e) {
      toggleNotification({ type: 'danger', message: errText(e) });
    }
  };
  return (
    <Box paddingTop={4}>
      <Status error={error} loading={loading} />
      {data && data.length === 0 && <Typography textColor="neutral600">No reports yet.</Typography>}
      {data && data.length > 0 && (
        <Table colCount={canModerate ? 6 : 5} rowCount={data.length + 1}>
          <Thead>
            <Tr>
              <Th>
                <Typography variant="sigma">Time</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Piece / link</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Reason</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Details</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Status</Typography>
              </Th>
              {canModerate && <Th />}
            </Tr>
          </Thead>
          <Tbody>
            {data.map((r) => (
              <Tr key={r.id}>
                <Td>
                  <Typography>{fmtDate(r.createdAt)}</Typography>
                </Td>
                <Td>
                  <Typography>{r.pieceTitle ?? '—'}</Typography>
                  <Typography variant="pi" textColor="neutral600" tag="div">
                    /s/{r.shareCode}
                  </Typography>
                </Td>
                <Td>
                  <Typography>{REASONS[r.reason] ?? r.reason}</Typography>
                </Td>
                <Td style={{ whiteSpace: 'normal', maxWidth: 320 }}>
                  <Typography>{r.details ?? '—'}</Typography>
                </Td>
                <Td>
                  <Badge active={!r.resolved}>{r.resolved ? 'Resolved' : 'Pending'}</Badge>
                </Td>
                {canModerate && (
                  <Td>
                    {!r.resolved && (
                      <Flex gap={2}>
                        <Button variant="tertiary" size="S" onClick={() => act(() => post(`${BASE}/reports/${encodeURIComponent(r.id)}/dismiss`), 'Marked as not a violation')}>
                          Not a violation
                        </Button>
                        <Button
                          variant="danger-light"
                          size="S"
                          onClick={() =>
                            window.confirm(`Remove link /s/${r.shareCode}? People opening it will see "no longer available".`) &&
                            act(() => del(`${BASE}/shares/${encodeURIComponent(r.shareCode)}`), 'Link removed')
                          }
                        >
                          Remove link
                        </Button>
                      </Flex>
                    )}
                  </Td>
                )}
              </Tr>
            ))}
          </Tbody>
        </Table>
      )}
    </Box>
  );
}

// ----------------------------------------------------------------------------------------------------- Thông báo

const KINDS = { news: 'News', update: 'App / content update', maintenance: 'Maintenance', promo: 'Promotion' };
const PLAN_NAMES = { free: 'Free', trial: 'Trial', pro: 'Pro' };
/** Bấm vào tin thì app làm gì; `field` = ô nhập thêm (mã bài / link / mã khuyến mãi). */
const ACTION_TYPES = {
  none: { label: 'Nothing (just read)' },
  upgrade: { label: 'Open the upgrade sheet', field: 'promoCode', placeholder: 'Promo code to prefill (optional)', optional: true },
  url: { label: 'Open a web link', field: 'url', placeholder: 'https://…' },
  lesson: { label: 'Open a lesson', field: 'id', placeholder: 'Lesson id, e.g. solo.c1-l1' },
  course: { label: 'Open a course', field: 'id', placeholder: 'Course id, e.g. solo' },
  song: { label: 'Open a song', field: 'id', placeholder: 'Song id, e.g. song:twinkle' },
  classes: { label: 'Open the Classes tab' },
  settings: { label: 'Open Settings' },
};
const STATUS = {
  scheduled: { label: 'Scheduled', active: true },
  live: { label: 'Live', active: true },
  expired: { label: 'Expired', active: false },
  cancelled: { label: 'Withdrawn', active: false },
};

const EMPTY_FORM = {
  kind: 'news',
  titleVi: '',
  bodyVi: '',
  titleEn: '',
  bodyEn: '',
  imageUrl: '',
  actionType: 'none',
  actionValue: '',
  plans: [],
  emails: '',
  sendAt: '',
  days: '30',
};

const parseEmails = (s) =>
  s
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter(Boolean);

function audienceOf(f) {
  const a = {};
  if (f.plans.length) a.plans = f.plans;
  const emails = parseEmails(f.emails);
  if (emails.length) a.emails = emails;
  return a;
}

function audienceText(a) {
  const parts = [];
  if (a?.plans?.length) parts.push(a.plans.map((p) => PLAN_NAMES[p] ?? p).join(' + '));
  if (a?.emails?.length) parts.push(`${a.emails.length} email${a.emails.length > 1 ? 's' : ''}`);
  return parts.length ? parts.join(' · ') : 'Everyone';
}

/** Form → thân request của piem-server (`BroadcastBody`). */
function toBody(f) {
  const def = ACTION_TYPES[f.actionType];
  const value = f.actionValue.trim();
  let action;
  if (f.actionType !== 'none') {
    action = { kind: f.actionType };
    if (def.field && value) action[def.field] = value;
  }
  const sendAt = f.sendAt ? new Date(f.sendAt).getTime() : undefined;
  const days = Math.min(365, Math.max(1, Number(f.days) || 30));
  return {
    kind: f.kind,
    titleVi: f.titleVi,
    bodyVi: f.bodyVi,
    titleEn: f.titleEn || undefined,
    bodyEn: f.bodyEn || undefined,
    imageUrl: f.imageUrl || undefined,
    action,
    audience: audienceOf(f),
    sendAt,
    expiresAt: (sendAt ?? Date.now()) + days * 86_400_000,
  };
}

function Labeled({ label, hint, children, flex = '1 1 240px' }) {
  return (
    <Box style={{ flex }}>
      <Typography variant="pi" fontWeight="bold" tag="div">
        {label}
      </Typography>
      <Box paddingTop={1}>{children}</Box>
      {hint && (
        <Typography variant="pi" textColor="neutral600" tag="div">
          {hint}
        </Typography>
      )}
    </Box>
  );
}

function ComposeForm({ onSent }) {
  const { post } = useFetchClient();
  const { toggleNotification } = useNotification();
  const [f, setF] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(null);
  const [count, setCount] = useState(null);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const def = ACTION_TYPES[f.actionType];
  const audienceKey = JSON.stringify(audienceOf(f));

  // Số người nhận dự kiến, tính lại khi đổi đối tượng (chờ 400 ms khi đang gõ email).
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      post(`${BASE}/broadcasts/audience-count`, { audience: JSON.parse(audienceKey) })
        .then((r) => live && setCount({ n: r.data.count }))
        .catch((e) => live && setCount({ error: errText(e) }));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [post, audienceKey]);

  const togglePlan = (p, on) => setF((x) => ({ ...x, plans: on ? [...x.plans, p] : x.plans.filter((q) => q !== p) }));
  const ready = f.titleVi.trim() && f.bodyVi.trim() && (!def.field || def.optional || f.actionValue.trim());

  const run = async (what) => {
    const body = toBody(f);
    if (what === 'send') {
      const when = body.sendAt ? `at ${fmtDate(body.sendAt)}` : 'now';
      const n = count?.n ?? '?';
      if (!window.confirm(`Send "${body.titleVi}" to ${n} account(s) ${when}? It appears in their in-app inbox.`)) return;
    }
    setBusy(what);
    try {
      if (what === 'test') {
        const r = await post(`${BASE}/broadcasts/test`, body);
        toggleNotification({ type: 'success', message: `Test sent to ${r.data.email} — open the PiEm app signed in with that email` });
      } else {
        const r = await post(`${BASE}/broadcasts`, body);
        const verb = r.data.status === 'scheduled' ? 'scheduled for' : 'sent to';
        toggleNotification({ type: 'success', message: `Notification ${verb} ${r.data.recipients} account(s)` });
        setF(EMPTY_FORM);
        onSent();
      }
    } catch (e) {
      toggleNotification({ type: 'danger', message: errText(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Box padding={4} background="neutral0" hasRadius shadow="tableShadow">
      <Typography variant="delta" tag="h3">
        New notification
      </Typography>
      <Typography variant="pi" textColor="neutral600" tag="p">
        Shows in the bell inbox of the PiEm app (web, desktop, Android) for matching accounts. Push to phones comes later.
      </Typography>
      <Flex direction="column" alignItems="stretch" gap={4} paddingTop={4}>
        <Flex gap={4} wrap="wrap" alignItems="flex-start">
          <Labeled label="Type" flex="0 1 220px">
            <SingleSelect aria-label="Type" value={f.kind} onChange={(v) => set('kind')(String(v))}>
              {Object.entries(KINDS).map(([k, label]) => (
                <SingleSelectOption key={k} value={k}>
                  {label}
                </SingleSelectOption>
              ))}
            </SingleSelect>
          </Labeled>
          <Labeled label="Image (optional)" hint="https:// link, shown above the text">
            <TextInput aria-label="Image URL" placeholder="https://…" value={f.imageUrl} onChange={(e) => set('imageUrl')(e.target.value)} />
          </Labeled>
        </Flex>
        <Flex gap={4} wrap="wrap" alignItems="flex-start">
          <Labeled label="Title — Vietnamese *" hint={`${f.titleVi.length}/120`}>
            <TextInput aria-label="Title (Vietnamese)" value={f.titleVi} maxLength={120} onChange={(e) => set('titleVi')(e.target.value)} />
          </Labeled>
          <Labeled label="Title — English" hint="Empty = English users see the Vietnamese text">
            <TextInput aria-label="Title (English)" value={f.titleEn} maxLength={120} onChange={(e) => set('titleEn')(e.target.value)} />
          </Labeled>
        </Flex>
        <Flex gap={4} wrap="wrap" alignItems="flex-start">
          <Labeled label="Message — Vietnamese *" hint={`${f.bodyVi.length}/2000`}>
            <Textarea aria-label="Message (Vietnamese)" value={f.bodyVi} maxLength={2000} onChange={(e) => set('bodyVi')(e.target.value)} />
          </Labeled>
          <Labeled label="Message — English">
            <Textarea aria-label="Message (English)" value={f.bodyEn} maxLength={2000} onChange={(e) => set('bodyEn')(e.target.value)} />
          </Labeled>
        </Flex>
        <Flex gap={4} wrap="wrap" alignItems="flex-start">
          <Labeled label="When tapped" flex="0 1 260px">
            <SingleSelect aria-label="When tapped" value={f.actionType} onChange={(v) => setF((x) => ({ ...x, actionType: String(v), actionValue: '' }))}>
              {Object.entries(ACTION_TYPES).map(([k, a]) => (
                <SingleSelectOption key={k} value={k}>
                  {a.label}
                </SingleSelectOption>
              ))}
            </SingleSelect>
          </Labeled>
          {def.field && (
            <Labeled label={def.field === 'url' ? 'Link' : def.field === 'promoCode' ? 'Promo code' : 'Id'}>
              <TextInput aria-label={def.placeholder} placeholder={def.placeholder} value={f.actionValue} onChange={(e) => set('actionValue')(e.target.value)} />
            </Labeled>
          )}
        </Flex>
        <Flex gap={4} wrap="wrap" alignItems="flex-start">
          <Labeled label="Plans" hint="None ticked = every plan" flex="0 1 260px">
            <Flex gap={4} paddingTop={2}>
              {Object.entries(PLAN_NAMES).map(([p, label]) => (
                <Checkbox key={p} checked={f.plans.includes(p)} onCheckedChange={(on) => togglePlan(p, on === true)}>
                  {label}
                </Checkbox>
              ))}
            </Flex>
          </Labeled>
          <Labeled label="Only these emails (optional)" hint="Separate with commas or new lines">
            <Textarea aria-label="Emails" value={f.emails} onChange={(e) => set('emails')(e.target.value)} />
          </Labeled>
        </Flex>
        <Flex gap={4} wrap="wrap" alignItems="flex-start">
          <Labeled label="Send at" hint="Empty = now (your local time)" flex="0 1 260px">
            <TextInput aria-label="Send at" type="datetime-local" value={f.sendAt} onChange={(e) => set('sendAt')(e.target.value)} />
          </Labeled>
          <Labeled label="Show for (days)" hint="Then it disappears from inboxes (1–365)" flex="0 1 200px">
            <TextInput aria-label="Show for days" value={f.days} onChange={(e) => set('days')(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} />
          </Labeled>
        </Flex>
        <Flex gap={3} alignItems="center" wrap="wrap">
          <Button onClick={() => run('send')} loading={busy === 'send'} disabled={!ready || !!busy || count?.n === 0}>
            {f.sendAt ? 'Schedule' : 'Send'}
          </Button>
          <Button variant="secondary" onClick={() => run('test')} loading={busy === 'test'} disabled={!ready || !!busy}>
            Send test to me
          </Button>
          <Typography textColor={count?.error || count?.n === 0 ? 'danger600' : 'neutral600'}>
            {count == null ? 'Counting recipients…' : count.error ? count.error : `${fmtInt(count.n)} matching account(s) right now`}
          </Typography>
        </Flex>
      </Flex>
    </Box>
  );
}

function Notifications({ canNotify }) {
  const { post } = useFetchClient();
  const { toggleNotification } = useNotification();
  const { data, error, loading, reload } = useApi('/broadcasts');
  const list = data?.broadcasts ?? [];
  const cancel = async (b) => {
    if (!window.confirm(`Withdraw "${b.titleVi}"? It disappears from every inbox.`)) return;
    try {
      await post(`${BASE}/broadcasts/${encodeURIComponent(b.id)}/cancel`, {});
      toggleNotification({ type: 'success', message: 'Notification withdrawn' });
      reload();
    } catch (e) {
      toggleNotification({ type: 'danger', message: errText(e) });
    }
  };
  return (
    <Flex direction="column" alignItems="stretch" gap={4} paddingTop={4}>
      {canNotify && <ComposeForm onSent={reload} />}
      <Status error={error} loading={loading} />
      {data && list.length === 0 && <Typography textColor="neutral600">No notifications sent yet.</Typography>}
      {list.length > 0 && (
        <Table colCount={canNotify ? 7 : 6} rowCount={list.length + 1}>
          <Thead>
            <Tr>
              <Th>
                <Typography variant="sigma">Send time</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Notification</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Audience</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Status</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Read</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">By</Typography>
              </Th>
              {canNotify && <Th />}
            </Tr>
          </Thead>
          <Tbody>
            {list.map((b) => (
              <Tr key={b.id}>
                <Td>
                  <Typography>{fmtDate(b.sendAt)}</Typography>
                  <Typography variant="pi" textColor="neutral600" tag="div">
                    until {fmtDay(b.expiresAt)}
                  </Typography>
                </Td>
                <Td style={{ whiteSpace: 'normal', maxWidth: 360 }}>
                  <Typography fontWeight="bold">{b.titleVi}</Typography>
                  <Typography variant="pi" textColor="neutral600" tag="div">
                    {KINDS[b.kind] ?? b.kind}
                    {b.titleEn ? ` · EN: ${b.titleEn}` : ''}
                  </Typography>
                </Td>
                <Td>
                  <Typography>{audienceText(b.audience)}</Typography>
                </Td>
                <Td>
                  <Badge active={STATUS[b.status]?.active}>{STATUS[b.status]?.label ?? b.status}</Badge>
                </Td>
                <Td>
                  <Typography>
                    {fmtInt(b.reads)} / {fmtInt(b.recipients)}
                  </Typography>
                </Td>
                <Td>
                  <Typography>{(b.createdBy ?? '').replace(/^cms:/, '')}</Typography>
                </Td>
                {canNotify && (
                  <Td>
                    {(b.status === 'live' || b.status === 'scheduled') && (
                      <Button variant="danger-light" size="S" onClick={() => cancel(b)}>
                        Withdraw
                      </Button>
                    )}
                  </Td>
                )}
              </Tr>
            ))}
          </Tbody>
        </Table>
      )}
    </Flex>
  );
}

// ----------------------------------------------------------------------------------------------------- Nhật ký

const ACTIONS = {
  grant: 'Grant / revoke plan',
  remove_share: 'Remove share link',
  dismiss_report: 'Report dismissed',
  refund_order: 'Refund order',
  broadcast: 'Send notification',
  broadcast_cancel: 'Withdraw notification',
};

function Logs() {
  const { data, error, loading } = useApi('/logs');
  return (
    <Box paddingTop={4}>
      <Status error={error} loading={loading} />
      {data && data.length === 0 && <Typography textColor="neutral600">No actions yet.</Typography>}
      {data && data.length > 0 && (
        <Table colCount={5} rowCount={data.length + 1}>
          <Thead>
            <Tr>
              <Th>
                <Typography variant="sigma">Time</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">By</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Action</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Target</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Details</Typography>
              </Th>
            </Tr>
          </Thead>
          <Tbody>
            {data.map((l) => (
              <Tr key={l.id}>
                <Td>
                  <Typography>{fmtDate(l.createdAt)}</Typography>
                </Td>
                <Td>
                  <Typography>{l.adminEmail}</Typography>
                </Td>
                <Td>
                  <Typography>{ACTIONS[l.action] ?? l.action}</Typography>
                </Td>
                <Td>
                  <Typography>{l.target ?? '—'}</Typography>
                </Td>
                <Td>
                  <Typography>{l.details ?? '—'}</Typography>
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      )}
    </Box>
  );
}

// ----------------------------------------------------------------------------------------------------- trang

const App = () => {
  const {
    allowedActions: { canGrant, canModerate, canNotify },
  } = useRBAC(PERMS);
  return (
    <Page.Main>
      <Page.Title>PiEm Admin</Page.Title>
      <Layouts.Header
        title="PiEm Admin"
        subtitle="Users, Pro plans, notifications to app users, abuse reports and the PiEm server audit log. Customers and orders are in Content Manager (synced automatically); campaigns and promo codes are edited there too."
      />
      <Layouts.Content>
        <Tabs.Root defaultValue="overview">
          <Tabs.List aria-label="PiEm admin">
            <Tabs.Trigger value="overview">Overview</Tabs.Trigger>
            <Tabs.Trigger value="users">Users</Tabs.Trigger>
            <Tabs.Trigger value="notifications">Notifications</Tabs.Trigger>
            <Tabs.Trigger value="reports">Abuse reports</Tabs.Trigger>
            <Tabs.Trigger value="logs">Audit log</Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="overview">
            <Overview />
          </Tabs.Content>
          <Tabs.Content value="users">
            <Users canGrant={canGrant} />
          </Tabs.Content>
          <Tabs.Content value="notifications">
            <Notifications canNotify={canNotify} />
          </Tabs.Content>
          <Tabs.Content value="reports">
            <Reports canModerate={canModerate} />
          </Tabs.Content>
          <Tabs.Content value="logs">
            <Logs />
          </Tabs.Content>
        </Tabs.Root>
      </Layouts.Content>
    </Page.Main>
  );
};

export default App;
