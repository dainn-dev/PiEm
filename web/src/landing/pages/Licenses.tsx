// Trang "Giấy phép phần mềm" (/licenses): thay cho việc mở thẳng THIRD_PARTY_NOTICES.txt. Đọc third-party-licenses.json
// (do scripts/licenses.mjs sinh, cùng dữ liệu với Cài đặt → Thông tin trong app): tài nguyên đi kèm (font, âm mẫu, bài
// hát…) thành thẻ; thư viện Rust / npm thành danh sách tìm được, lọc theo nguồn và giấy phép, bấm để đọc văn bản.
import { useEffect, useMemo, useState } from 'react';
import { fmtInt, t } from '../../i18n';
import { loadLicenses, NOTICES_URL, type LicenseComponent, type LicenseData } from '../../ui/ThirdPartyLicenses';
import { LegalNav } from './Legal';

type Source = 'all' | 'rust' | 'npm';

/** Giấy phép thực dùng (gói cho chọn "MIT OR Apache-2.0" → PiEm dùng MIT). */
const licenseOf = (c: LicenseComponent) => c.used ?? c.license;
const keyOf = (c: LicenseComponent) => `${c.kind}:${c.name}@${c.version}`;
/** Số chip giấy phép hiện riêng; phần còn lại gom vào "Khác". */
const TOP_LICENSES = 6;
const OTHER = '__other__';

export function LicensesPage() {
  const [data, setData] = useState<LicenseData | null>(null);
  const [error, setError] = useState(false);
  const [source, setSource] = useState<Source>('all');
  const [license, setLicense] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadLicenses().then(
      (d) => alive && setData(d),
      () => alive && setError(true),
    );
    return () => {
      alive = false;
    };
  }, []);

  const assets = useMemo(() => data?.components.filter((c) => c.kind === 'asset') ?? [], [data]);
  const libs = useMemo(() => data?.components.filter((c) => c.kind !== 'asset') ?? [], [data]);

  // Chip giấy phép: đếm theo thư viện của nguồn đang chọn.
  const chips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of libs) if (source === 'all' || c.kind === source) counts.set(licenseOf(c), (counts.get(licenseOf(c)) ?? 0) + 1);
    const sorted = [...counts].sort((a, b) => b[1] - a[1]);
    const top = sorted.slice(0, TOP_LICENSES);
    const rest = sorted.slice(TOP_LICENSES).reduce((n, [, k]) => n + k, 0);
    return { top, rest, topSet: new Set(top.map(([l]) => l)) };
  }, [libs, source]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return libs.filter((c) => {
      if (source !== 'all' && c.kind !== source) return false;
      if (license === OTHER ? chips.topSet.has(licenseOf(c)) : license && licenseOf(c) !== license) return false;
      return !q || `${c.name} ${c.version} ${c.license} ${c.used ?? ''} ${c.author ?? ''}`.toLowerCase().includes(q);
    });
  }, [libs, source, license, query, chips]);

  return (
    <section className="lp-section lp-legal">
      <div className="lp-wrap lp-legal-grid">
        <LegalNav active="licenses" />
        <div className="lp-lic">
          <header className="lp-lic-head">
            <p className="lp-eyebrow">{t('Mã nguồn mở')}</p>
            <h1>{t('Giấy phép phần mềm')}</h1>
            <p className="lp-lic-lead">
              {t('PiEm được xây dựng trên nhiều phần mềm và tài nguyên mã nguồn mở. Cảm ơn các tác giả — dưới đây là từng thành phần kèm văn bản giấy phép đầy đủ.')}
            </p>
          </header>

          {error ? (
            <p className="lp-muted">{t('Không tải được danh sách giấy phép. Hãy thử tải lại trang.')}</p>
          ) : !data ? (
            <p className="lp-muted">{t('Đang tải danh sách giấy phép…')}</p>
          ) : (
            <>
              <div className="lp-lic-stats">
                <Stat value={data.counts.rust} label={t('thư viện Rust')} />
                <Stat value={data.counts.npm} label={t('gói npm')} />
                <Stat value={data.counts.assets} label={t('tài nguyên')} />
                <Stat value={data.counts.texts} label={t('văn bản giấy phép')} />
              </div>

              <h2 className="lp-lic-h2">{t('Tài nguyên đi kèm')}</h2>
              <div className="lp-lic-assets">
                {assets.map((c) => (
                  <AssetCard key={keyOf(c)} c={c} data={data} open={open === keyOf(c)} onToggle={() => setOpen(open === keyOf(c) ? null : keyOf(c))} />
                ))}
              </div>

              <h2 className="lp-lic-h2">{t('Thư viện mã nguồn mở')}</h2>
              <div className="lp-lic-tools">
                <div className="lp-lic-tabs" role="tablist" aria-label={t('Nguồn')}>
                  {(
                    [
                      ['all', t('Tất cả'), libs.length],
                      ['rust', 'Rust', data.counts.rust],
                      ['npm', 'npm', data.counts.npm],
                    ] as const
                  ).map(([id, label, n]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={source === id}
                      className={source === id ? 'on' : ''}
                      onClick={() => {
                        setSource(id);
                        setLicense(null);
                      }}
                    >
                      {label} <span>{fmtInt(n)}</span>
                    </button>
                  ))}
                </div>
                <input
                  className="lp-input lp-lic-search"
                  type="search"
                  placeholder={t('Tìm theo tên hoặc giấy phép')}
                  aria-label={t('Tìm theo tên hoặc giấy phép')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div className="lp-lic-chips" aria-label={t('Lọc theo giấy phép')}>
                <button type="button" className={license === null ? 'on' : ''} onClick={() => setLicense(null)}>
                  {t('Mọi giấy phép')}
                </button>
                {chips.top.map(([l, n]) => (
                  <button key={l} type="button" className={license === l ? 'on' : ''} onClick={() => setLicense(license === l ? null : l)}>
                    {l} <span>{fmtInt(n)}</span>
                  </button>
                ))}
                {chips.rest > 0 && (
                  <button type="button" className={license === OTHER ? 'on' : ''} onClick={() => setLicense(license === OTHER ? null : OTHER)}>
                    {t('Khác')} <span>{fmtInt(chips.rest)}</span>
                  </button>
                )}
              </div>

              <p className="lp-lic-count lp-muted">{t('{n} thành phần', { n: fmtInt(shown.length) })}</p>
              {shown.length ? (
                <ul className="lp-lic-list">
                  {shown.map((c) => (
                    <LibRow key={keyOf(c)} c={c} data={data} open={open === keyOf(c)} onToggle={() => setOpen(open === keyOf(c) ? null : keyOf(c))} />
                  ))}
                </ul>
              ) : (
                <p className="lp-lic-empty lp-muted">{t('Không có thành phần nào khớp.')}</p>
              )}

              <div className="lp-lic-foot">
                <p className="lp-muted">{t('Cần bản văn bản thuần (kèm trong bộ cài và APK)?')}</p>
                <a className="lp-btn lp-btn-outline lp-btn-sm" href={NOTICES_URL} download>
                  {t('Tải THIRD_PARTY_NOTICES.txt')}
                </a>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="lp-lic-stat">
      <b>{fmtInt(value)}</b>
      <span>{label}</span>
    </div>
  );
}

function LicenseTexts({ c, data }: { c: LicenseComponent; data: LicenseData }) {
  return (
    <div className="lp-lic-texts">
      {c.note && <p className="lp-lic-note">{c.note}</p>}
      {c.texts.map((id) => (
        <pre key={id}>{data.texts[id] ?? ''}</pre>
      ))}
    </div>
  );
}

function AssetCard({ c, data, open, onToggle }: { c: LicenseComponent; data: LicenseData; open: boolean; onToggle: () => void }) {
  return (
    <article className={`lp-lic-asset${open ? ' open' : ''}`}>
      <div className="lp-lic-asset-head">
        <h3>{c.name}</h3>
        <span className="lp-lic-pill">{licenseOf(c)}</span>
      </div>
      {c.author && <p className="lp-lic-meta">{c.author}</p>}
      <p className="lp-lic-meta">
        {c.bundled === false ? t('Không nằm trong bộ cài — tải hoặc cài riêng khi cần') : t('Có trong bộ cài')}
      </p>
      <div className="lp-lic-actions">
        <button type="button" className="lp-btn lp-btn-ghost lp-btn-sm" aria-expanded={open} onClick={onToggle}>
          {open ? t('Ẩn giấy phép') : t('Xem giấy phép')}
        </button>
        {c.url && (
          <a className="lp-lic-link" href={c.url} target="_blank" rel="noreferrer">
            {t('Trang dự án')} ↗
          </a>
        )}
      </div>
      {open && <LicenseTexts c={c} data={data} />}
    </article>
  );
}

function LibRow({ c, data, open, onToggle }: { c: LicenseComponent; data: LicenseData; open: boolean; onToggle: () => void }) {
  return (
    <li className={open ? 'open' : ''}>
      <button type="button" className="lp-lic-row" aria-expanded={open} onClick={onToggle}>
        <span className="lp-lic-name">
          <b>{c.name}</b> <span className="lp-muted">{c.version}</span>
        </span>
        <span className="lp-lic-kind">{c.kind === 'rust' ? 'Rust' : 'npm'}</span>
        <span className="lp-lic-pill">{licenseOf(c)}</span>
        <span className="lp-lic-caret" aria-hidden>
          {open ? '−' : '+'}
        </span>
      </button>
      {open && (
        <div className="lp-lic-detail">
          <p className="lp-lic-meta">
            {c.used && c.used !== c.license && <>{t('Gói cho chọn {all}; PiEm dùng theo {used}.', { all: c.license, used: c.used })} </>}
            {c.author && <>{c.author} · </>}
            {c.url && (
              <a className="lp-lic-link" href={c.url} target="_blank" rel="noreferrer">
                {t('Trang dự án')} ↗
              </a>
            )}
          </p>
          <LicenseTexts c={c} data={data} />
        </div>
      )}
    </li>
  );
}
