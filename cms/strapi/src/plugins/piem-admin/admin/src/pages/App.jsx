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

const fmtDate = (ms) => (ms ? new Date(ms).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtDay = (ms) => (ms ? new Date(ms).toLocaleDateString('vi-VN') : '—');
const fmtInt = (n) => Number(n ?? 0).toLocaleString('vi-VN');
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
  if (loading) return <Loader small>Đang tải…</Loader>;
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
          <Stat label="Người dùng" value={fmtInt(data.totalUsers)} />
          <Stat label="Đang dùng Pro / dùng thử" value={fmtInt(data.activeProUsers)} />
          <Stat label="Bài sáng tác" value={fmtInt(data.totalPieces)} />
          <Stat label="Đơn hàng đã trả" value={fmtInt(data.totalOrders)} />
          <Stat label="Doanh thu" value={`${fmtInt(data.totalRevenue)} đ`} />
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
      toggleNotification({ type: 'success', message: r.data?.message ?? 'Đã cập nhật gói' });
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
        Cấp / thu hồi gói
      </Typography>
      <Flex gap={3} paddingTop={3} alignItems="flex-end" wrap="wrap">
        <Box style={{ flex: '2 1 240px' }}>
          <TextInput aria-label="Email" placeholder="email@vi-du.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Box>
        <Box style={{ flex: '1 1 140px' }}>
          <SingleSelect aria-label="Gói" value={plan} onChange={(v) => setPlan(String(v))}>
            <SingleSelectOption value="pro">Pro</SingleSelectOption>
            <SingleSelectOption value="free">Về Free</SingleSelectOption>
          </SingleSelect>
        </Box>
        {plan === 'pro' && (
          <Box style={{ flex: '1 1 160px' }}>
            <TextInput
              aria-label="Số ngày"
              placeholder="Số ngày (trống = mãi mãi)"
              value={days}
              onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, ''))}
            />
          </Box>
        )}
        <Button onClick={submit} loading={busy} disabled={!email.includes('@')}>
          Áp dụng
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
            aria-label="Tìm người dùng"
            placeholder="Tìm theo email hoặc tên"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && setSearch(q.trim())}
          />
        </Box>
        <Button variant="secondary" onClick={() => setSearch(q.trim())}>
          Tìm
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
                <Typography variant="sigma">Tên</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Gói</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Hết hạn</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Tạo lúc</Typography>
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
                  <Typography>{u.plan === 'free' ? '—' : u.expires ? fmtDay(u.expires) : 'không hết hạn'}</Typography>
                </Td>
                <Td>
                  <Typography>{fmtDay(u.created)}</Typography>
                </Td>
                {canGrant && (
                  <Td>
                    <Button variant="tertiary" size="S" onClick={() => setEmail(u.email)}>
                      Chọn
                    </Button>
                  </Td>
                )}
              </Tr>
            ))}
          </Tbody>
        </Table>
      )}
      {data && data.length === 0 && <Typography textColor="neutral600">Không có người dùng khớp.</Typography>}
    </Flex>
  );
}

// ----------------------------------------------------------------------------------------------------- Báo cáo

const REASONS = { copyright: 'Bản quyền', spam: 'Spam', inappropriate: 'Không phù hợp', other: 'Khác' };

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
      {data && data.length === 0 && <Typography textColor="neutral600">Chưa có báo cáo nào.</Typography>}
      {data && data.length > 0 && (
        <Table colCount={canModerate ? 6 : 5} rowCount={data.length + 1}>
          <Thead>
            <Tr>
              <Th>
                <Typography variant="sigma">Lúc</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Bài / link</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Lý do</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Chi tiết</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Trạng thái</Typography>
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
                  <Badge active={!r.resolved}>{r.resolved ? 'Đã xử lý' : 'Chờ xử lý'}</Badge>
                </Td>
                {canModerate && (
                  <Td>
                    {!r.resolved && (
                      <Flex gap={2}>
                        <Button variant="tertiary" size="S" onClick={() => act(() => post(`${BASE}/reports/${encodeURIComponent(r.id)}/dismiss`), 'Đã đánh dấu không vi phạm')}>
                          Không vi phạm
                        </Button>
                        <Button
                          variant="danger-light"
                          size="S"
                          onClick={() =>
                            window.confirm(`Gỡ link /s/${r.shareCode}? Người mở link sẽ thấy "không còn".`) &&
                            act(() => del(`${BASE}/shares/${encodeURIComponent(r.shareCode)}`), 'Đã gỡ link')
                          }
                        >
                          Gỡ link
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
  grant: 'Cấp / thu gói',
  remove_share: 'Gỡ link chia sẻ',
  dismiss_report: 'Báo cáo không vi phạm',
};

function Logs() {
  const { data, error, loading } = useApi('/logs');
  return (
    <Box paddingTop={4}>
      <Status error={error} loading={loading} />
      {data && data.length === 0 && <Typography textColor="neutral600">Chưa có thao tác nào.</Typography>}
      {data && data.length > 0 && (
        <Table colCount={5} rowCount={data.length + 1}>
          <Thead>
            <Tr>
              <Th>
                <Typography variant="sigma">Lúc</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Người thao tác</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Thao tác</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Đối tượng</Typography>
              </Th>
              <Th>
                <Typography variant="sigma">Chi tiết</Typography>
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
      <Page.Title>PiEm · Quản trị</Page.Title>
      <Layouts.Header
        title="PiEm · Quản trị"
        subtitle="Người dùng, gói Pro, báo cáo vi phạm và nhật ký của máy chủ PiEm. Chiến dịch và mã khuyến mãi soạn ở Content Manager."
      />
      <Layouts.Content>
        <Tabs.Root defaultValue="overview">
          <Tabs.List aria-label="Quản trị PiEm">
            <Tabs.Trigger value="overview">Tổng quan</Tabs.Trigger>
            <Tabs.Trigger value="users">Người dùng</Tabs.Trigger>
            <Tabs.Trigger value="reports">Báo cáo vi phạm</Tabs.Trigger>
            <Tabs.Trigger value="logs">Nhật ký</Tabs.Trigger>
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
