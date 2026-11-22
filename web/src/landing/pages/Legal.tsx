// Trang pháp lý: Điều khoản sử dụng, Chính sách quyền riêng tư, thanh toán, hoàn tiền, EULA. Nội dung là legal/*.md (chép sang
// assets/legal/ bởi scripts/licenses.mjs, phục vụ tại /legal/…), theo ngôn ngữ đang chọn.
import { useEffect, useState } from 'react';
import { getLang, t, useLang, type MsgKey } from '../../i18n';
import { Link } from '../router';
import { Markdown } from '../markdown';

export type LegalDoc = 'terms' | 'privacy' | 'payment' | 'refund' | 'eula';

export const LEGAL_PAGES: { doc: LegalDoc; path: string; label: MsgKey }[] = [
  { doc: 'terms', path: '/terms', label: 'Điều khoản sử dụng' },
  { doc: 'privacy', path: '/privacy', label: 'Chính sách quyền riêng tư' },
  { doc: 'payment', path: '/payment', label: 'Chính sách thanh toán' },
  { doc: 'refund', path: '/refund', label: 'Chính sách hoàn tiền' },
  { doc: 'eula', path: '/eula', label: 'Thoả thuận cấp phép (EULA)' },
];

const fileOf = (doc: LegalDoc, lang: string) => (doc === 'eula' ? '/legal/EULA.txt' : `/legal/${doc}.${lang === 'en' ? 'en' : 'vi'}.md`);

export function LegalPage({ doc }: { doc: LegalDoc }) {
  const lang = useLang();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let live = true;
    setText(null);
    setError(false);
    fetch(fileOf(doc, getLang()), { cache: 'no-cache' })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((s) => live && setText(s))
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, [doc, lang]);

  return (
    <section className="lp-section lp-legal">
      <div className="lp-wrap lp-legal-grid">
        <nav className="lp-legal-nav" aria-label={t('Pháp lý')}>
          <p className="lp-eyebrow">{t('Pháp lý')}</p>
          {LEGAL_PAGES.map((p) => (
            <Link key={p.doc} to={p.path} className={p.doc === doc ? 'active' : ''}>
              {t(p.label)}
            </Link>
          ))}
          <a href="/THIRD_PARTY_NOTICES.txt" target="_blank" rel="noreferrer">
            {t('Giấy phép phần mềm')}
          </a>
        </nav>
        <article className="lp-legal-body">
          {error ? (
            <p className="lp-muted">{t('Không tải được tài liệu. Hãy thử tải lại trang.')}</p>
          ) : text === null ? (
            <p className="lp-muted">{t('Đang tải…')}</p>
          ) : doc === 'eula' ? (
            <pre className="lp-legal-pre">{text}</pre>
          ) : (
            <Markdown source={text} />
          )}
        </article>
      </div>
    </section>
  );
}
