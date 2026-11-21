import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { installNativeSafeArea } from './platform/safeArea';
import { useLang } from './i18n';

// Vùng an toàn do app Android báo (thanh hệ thống, tai thỏ) → biến CSS --native-safe-*.
installNativeSafeArea();

// Không bọc StrictMode: nó mount effect 2 lần trong dev, tạo 2 WebGL context và 2 bộ âm thanh.
// Root theo dõi ngôn ngữ: đổi ngôn ngữ → vẽ lại cả cây (không component nào dùng memo), engine 3D / âm thanh giữ nguyên.
function Root() {
  useLang();
  return <App />;
}

createRoot(document.getElementById('root')!).render(<Root />);
