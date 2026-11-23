// Cài đặt → Thông tin: "Giấy phép bên thứ ba" và văn bản pháp lý (EULA, Điều khoản, Chính sách quyền riêng tư).
//
// Dữ liệu do `node scripts/licenses.mjs` sinh vào assets/ (publicDir của Vite → có trong web/dist, bộ cài, APK và trên
// https://piano.dainn.online):
//   third-party-licenses.json   danh sách thành phần + văn bản giấy phép (gom trùng) — nạp lười khi mở mục này
//   THIRD_PARTY_NOTICES.txt     bản văn bản đầy đủ
//   legal/EULA.txt, legal/terms.{vi,en}.md, legal/privacy.{vi,en}.md   bản sao từ legal/
// Đường dẫn tương đối theo BASE_URL của bản build nên chạy được cả trong Tauri (desktop / Android) lẫn bản web;
// trên web mở thẳng được, vd. https://piano.dainn.online/legal/privacy.vi.md.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { t, useLang } from '../i18n';

export interface LicenseComponent {
  kind: 'asset' | 'rust' | 'npm';
  name: string;
  version: string;
  license: string;
  /** Giấy phép PiEm dùng khi gói cho chọn (vd "MIT OR Apache-2.0" → "MIT"). */
  used?: string;
  url: string;
  author?: string;
  /** Tài nguyên: false = không nằm trong bộ cài (tải khi cần / chương trình riêng). */
  bundled?: boolean;
  note?: string;
  texts: string[];
}

export interface LicenseData {
  counts: { rust: number; npm: number; assets: number; texts: number };
  components: LicenseComponent[];
  texts: Record<string, string>;
}

const BASE = import.meta.env.BASE_URL;
export const NOTICES_URL = `${BASE}THIRD_PARTY_NOTICES.txt`;
export const AUDIVERIS_SOURCE_URL = 'https://github.com/Audiveris/audiveris';

let dataPromise: Promise<LicenseData> | null = null;
/** Nạp third-party-licenses.json một lần (dùng chung cho Cài đặt trong app và trang /licenses của landing). */
export function loadLicenses(): Promise<LicenseData> {
  dataPromise ??= fetch(`${BASE}third-party-licenses.json`).then(async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()) as LicenseData;
  });
  dataPromise.catch(() => (dataPromise = null)); // lỗi → lần mở sau thử lại
  return dataPromise;
}

const fieldStyle: CSSProperties = {
  width: '100%',
  minHeight: 40,
  boxSizing: 'border-box',
  padding: '8px 14px',
  color: 'var(--fg)',
  font: 'inherit',
  fontSize: 13,
  background: 'rgba(0, 0, 0, 0.3)',
  border: '1px solid var(--border-strong)',
  borderRadius: 8,
};
const listStyle: CSSProperties = { listStyle: 'none', margin: 0, padding: 0, maxHeight: 320, overflow: 'auto' };
const rowBtnStyle: CSSProperties = {
  display: 'flex',
  width: '100%',
  justifyContent: 'space-between',
  gap: 8,
  padding: '4px 2px',
  font: 'inherit',
  fontSize: 12,
  color: 'var(--fg)',
  textAlign: 'left',
  background: 'none',
  border: 0,
  borderBottom: '1px solid var(--border)',
  cursor: 'pointer',
};
const textStyle: CSSProperties = { maxHeight: 260, marginTop: 6 };
const linkStyle: CSSProperties = { color: 'inherit', overflowWrap: 'anywhere' };

const KIND_LABEL: Record<LicenseComponent['kind'], string> = { asset: '', rust: 'Rust', npm: 'npm' };

/** Danh sách thành phần bên thứ ba, tìm được, bấm một dòng để xem văn bản giấy phép. */
export function ThirdPartyLicenses() {
  const [data, setData] = useState<LicenseData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadLicenses().then(
      (d) => alive && setData(d),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, []);

  const shown = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    if (!q) return data.components;
    return data.components.filter((c) => `${c.name} ${c.version} ${c.license} ${c.used ?? ''}`.toLowerCase().includes(q));
  }, [data, query]);

  if (error) {
    return (
      <div className="update-error">
        {t('Không tải được danh sách giấy phép ({e}). Bản dev: chạy node scripts/licenses.mjs để sinh.', { e: error })}
      </div>
    );
  }
  if (!data) return <div>{t('Đang tải danh sách giấy phép…')}</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div>
        {t('{rust} crate Rust · {npm} gói npm · {assets} tài nguyên', data.counts)} ·{' '}
        <a href={NOTICES_URL} target="_blank" rel="noreferrer" style={linkStyle}>
          THIRD_PARTY_NOTICES.txt
        </a>
      </div>
      <input
        type="search"
        placeholder={t('Tìm theo tên hoặc giấy phép')}
        aria-label={t('Tìm theo tên hoặc giấy phép')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        style={fieldStyle}
      />
      <ul style={listStyle}>
        {shown.map((c) => {
          const key = `${c.kind}:${c.name}@${c.version}`;
          const isOpen = open === key;
          return (
            <li key={key}>
              <button type="button" style={rowBtnStyle} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : key)}>
                <span style={{ overflowWrap: 'anywhere' }}>
                  {c.name} {c.version && <span style={{ color: 'var(--muted)' }}>{c.version}</span>}
                  {KIND_LABEL[c.kind] && <span style={{ color: 'var(--muted)' }}> · {KIND_LABEL[c.kind]}</span>}
                </span>
                <span style={{ color: 'var(--muted)', textAlign: 'right' }}>{c.used || c.license}</span>
              </button>
              {isOpen && (
                <div style={{ padding: '6px 2px 10px' }}>
                  {c.author && <div>{t('Tác giả: {a}', { a: c.author })}</div>}
                  {c.used && c.used !== c.license && <div>{t('Giấy phép gốc: {l} — PiEm dùng theo {u}', { l: c.license, u: c.used })}</div>}
                  {c.kind === 'asset' && c.bundled === false && <div>{t('Không nằm trong bộ cài (tải khi cần hoặc chương trình riêng).')}</div>}
                  {c.note && <div>{c.note}</div>}
                  {c.url && (
                    <a href={c.url} target="_blank" rel="noreferrer" style={linkStyle}>
                      {c.url}
                    </a>
                  )}
                  {c.texts.map((id) => (
                    <pre key={id} className="update-notes" style={textStyle}>
                      {data.texts[id]}
                    </pre>
                  ))}
                </div>
              )}
            </li>
          );
        })}
        {shown.length === 0 && <li>{t('Không có kết quả.')}</li>}
      </ul>
    </div>
  );
}

type LegalDoc = 'eula' | 'terms' | 'privacy';

function legalUrl(doc: LegalDoc, lang: string): string {
  return doc === 'eula' ? `${BASE}legal/EULA.txt` : `${BASE}legal/${doc}.${lang === 'en' ? 'en' : 'vi'}.md`;
}

/** Nút mở EULA / Điều khoản / Chính sách quyền riêng tư, hiện ngay trong bảng (không rời app). */
export function LegalLinks() {
  const lang = useLang();
  const [doc, setDoc] = useState<LegalDoc | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!doc) return;
    let alive = true;
    setText(null);
    setError(null);
    fetch(legalUrl(doc, lang))
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const s = (await r.text()).replace(/^﻿/, '');
        if (alive) setText(s);
      })
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [doc, lang]);

  const docs: [LegalDoc, string][] = [
    ['terms', t('Điều khoản sử dụng')],
    ['privacy', t('Chính sách quyền riêng tư')],
    ['eula', t('Thoả thuận cấp phép (EULA)')],
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="update-actions" style={{ flexWrap: 'wrap' }}>
        {docs.map(([d, label]) => (
          <button
            key={d}
            type="button"
            className={`btn${doc === d ? ' active' : ''}`}
            aria-pressed={doc === d}
            onClick={(e) => (e.currentTarget.blur(), setDoc(doc === d ? null : d))}
          >
            {label}
          </button>
        ))}
      </div>
      {doc && (
        <>
          {error ? (
            <div className="update-error">{t('Không mở được tài liệu ({e}).', { e: error })}</div>
          ) : (
            <pre className="update-notes" style={{ maxHeight: 320 }}>
              {text ?? t('Đang tải…')}
            </pre>
          )}
          <a href={legalUrl(doc, lang)} target="_blank" rel="noreferrer" style={linkStyle}>
            {t('Mở trong cửa sổ mới')}
          </a>
        </>
      )}
    </div>
  );
}
