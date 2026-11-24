import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { isTauri } from './platform';
import { installNativeSafeArea } from './platform/safeArea';
import { useLang } from './i18n';
import { captureReferral } from './account/referral';

// App học / chơi đàn chỉ chạy trong app (Tauri: Windows, macOS, Android). Trình duyệt thấy landing page (giới thiệu,
// tải app, tài khoản, mua gói). Hai phần nạp động nên trình duyệt không tải three.js / WASM / âm thanh.
// Phát triển: `?app` (chỉ khi `npm run dev`) hoặc VITE_WEB_APP=1 để mở app trong trình duyệt (E2E, thử giao diện).
const showApp =
  isTauri ||
  import.meta.env.VITE_WEB_APP === '1' ||
  (import.meta.env.DEV && new URLSearchParams(location.search).has('app'));

const App = lazy(() => import('./App').then((m) => ({ default: m.App })));
const Landing = lazy(() => import('./landing/Landing').then((m) => ({ default: m.Landing })));

// Vùng an toàn do app Android báo (thanh hệ thống, tai thỏ) → biến CSS --native-safe-*.
if (showApp) installNativeSafeArea();

// Link giới thiệu bạn bè `?ref=MÃ` ở bất kỳ trang nào → lưu để gửi kèm khi đăng ký (account/referral.ts).
captureReferral();

// Không bọc StrictMode: nó mount effect 2 lần trong dev, tạo 2 WebGL context và 2 bộ âm thanh.
// Root theo dõi ngôn ngữ: đổi ngôn ngữ → vẽ lại cả cây (không component nào dùng memo), engine 3D / âm thanh giữ nguyên.
function Root() {
  useLang();
  return <Suspense fallback={null}>{showApp ? <App /> : <Landing />}</Suspense>;
}

createRoot(document.getElementById('root')!).render(<Root />);
