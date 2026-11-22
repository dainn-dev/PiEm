// Ảnh bìa bài hát sinh tự động (không cần tài nguyên ảnh, không lo bản quyền): nền chuyển màu theo thể loại, lệch sắc độ
// theo mã bài; vài vòng tròn mờ; khuông 5 dòng với một nét giai điệu ngắn. Cùng mã bài → luôn cùng một bìa.
// Đặt trong .lib-song-cover (position: relative) — phủ kín khung, nội dung khác của khung (nhịp, biểu tượng) nằm trên.
import { useId } from 'react';
import type { Genre } from '../../content/schema';

const GENRE_HUE: Record<Genre, number> = { kids: 205, folk: 125, classical: 268, holiday: 350, exercise: 32 };

/** Số giả ngẫu nhiên lặp lại được theo chuỗi (FNV-1a + xorshift). */
function rng(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) / 0x1_0000_0000;
  };
}

export function CoverArt({ id, genre }: { id: string; genre: Genre }) {
  const gid = useId();
  const r = rng(id);
  const hue = GENRE_HUE[genre] + Math.round((r() - 0.5) * 90);
  const c1 = `hsl(${hue} 82% 62%)`;
  const c2 = `hsl(${hue + 28} 70% 34%)`;
  const angle = Math.round(r() * 90);
  const blobs = [0, 1, 2].map(() => ({ x: r() * 100, y: r() * 100, rad: 18 + r() * 30 }));
  // Khuông: 5 dòng cách 6, dòng giữa y = 54. Nốt đi bậc ngẫu nhiên trong khuông (vị trí = nửa khoảng cách dòng).
  const lines = [42, 48, 54, 60, 66];
  const count = 4 + Math.floor(r() * 3);
  const gap = 64 / (count - 1);
  let step = Math.floor(r() * 7) + 1;
  const notes = Array.from({ length: count }, (_, i) => {
    if (i > 0) step = Math.max(0, Math.min(8, step + Math.floor(r() * 7) - 3));
    return { x: 18 + i * gap, y: 66 - step * 3 };
  });
  // Nối móc từng cặp nốt (móc đơn) ở khoảng một nửa số bìa.
  const beams = r() < 0.5;
  return (
    <svg className="lib-cover-art" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <linearGradient id={gid} gradientTransform={`rotate(${angle} 0.5 0.5)`}>
          <stop offset="0" stopColor={c1} />
          <stop offset="1" stopColor={c2} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#${gid})`} />
      {blobs.map((b, i) => (
        <circle key={i} cx={b.x} cy={b.y} r={b.rad} fill="#fff" opacity={0.07 + i * 0.03} />
      ))}
      {lines.map((y) => (
        <line key={y} x1="8" x2="92" y1={y} y2={y} stroke="#fff" strokeOpacity="0.28" strokeWidth="0.9" />
      ))}
      {notes.map((n, i) => (
        <g key={i} fill="#fff" fillOpacity="0.92">
          <ellipse cx={n.x} cy={n.y} rx="4.3" ry="3.2" transform={`rotate(-22 ${n.x} ${n.y})`} />
          <rect x={n.x + 3.2} y={n.y - 17} width="1.2" height="17" />
        </g>
      ))}
      {beams &&
        notes.map((n, i) => {
          const m = notes[i + 1];
          if (i % 2 || !m) return null;
          return <line key={`b${i}`} x1={n.x + 3.8} y1={n.y - 17} x2={m.x + 3.8} y2={m.y - 17} stroke="#fff" strokeOpacity="0.92" strokeWidth="3" />;
        })}
    </svg>
  );
}
