// Trang "PiEm · Quản trị" trong Strapi: Tổng quan · Người dùng (tìm, cấp / thu Pro) · Báo cáo vi phạm · Nhật ký.
// Dữ liệu lấy qua route admin của plugin (/piem-admin/*), plugin chuyển tiếp tới API admin của piem-server.
import { useCallback, useEffect, useState } from 'react';
import { Layouts, Page, useFetchClient, useNotification, useRBAC } from '@strapi/strapi/admin';
import {
  Badge,
  Box,
  Button,
  Flex,
  Loader,
  SingleSelect,
  SingleSelectOption,
  Table,
  Tabs,
  Tbody,
  Td,
  TextInput,
  Th,
  Thead,
  Tr,
  Typography,
} from '@strapi/design-system';

const BASE = '/piem-admin';
const perm = (uid) => [{ action: `plugin::piem-admin.${uid}`, subject: null }];
const PERMS = { grant: perm('grant'), moderate: perm('moderate') };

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

// ----------------------------------------------------------------------------------------------------- Nhật ký

const ACTIONS = {
  grant: 'Grant / revoke plan',
  remove_share: 'Remove share link',
  dismiss_report: 'Report dismissed',
  refund_order: 'Refund order',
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
    allowedActions: { canGrant, canModerate },
  } = useRBAC(PERMS);
  return (
    <Page.Main>
      <Page.Title>PiEm Admin</Page.Title>
      <Layouts.Header
        title="PiEm Admin"
        subtitle="Users, Pro plans, abuse reports and the PiEm server audit log. Customers and orders are in Content Manager (synced automatically); campaigns and promo codes are edited there too."
      />
      <Layouts.Content>
        <Tabs.Root defaultValue="overview">
          <Tabs.List aria-label="PiEm admin">
            <Tabs.Trigger value="overview">Overview</Tabs.Trigger>
            <Tabs.Trigger value="users">Users</Tabs.Trigger>
            <Tabs.Trigger value="reports">Abuse reports</Tabs.Trigger>
            <Tabs.Trigger value="logs">Audit log</Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="overview">
            <Overview />
          </Tabs.Content>
          <Tabs.Content value="users">
            <Users canGrant={canGrant} />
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
