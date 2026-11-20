import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { installNativeSafeArea } from './platform/safeArea';

// Vùng an toàn do app Android báo (thanh hệ thống, tai thỏ) → biến CSS --native-safe-*.
installNativeSafeArea();

// Không bọc StrictMode: nó mount effect 2 lần trong dev, tạo 2 WebGL context và 2 bộ âm thanh.
createRoot(document.getElementById('root')!).render(<App />);
