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

/**
 * EULA.txt (kèm bộ cài, song ngữ, xuống dòng cứng ~110 cột) → markdown cho một ngôn ngữ: tiêu đề, dòng phiên bản,
 * "1. MỤC" thành tiêu đề, các dòng liền nhau gộp thành đoạn.
 */
export function eulaToMarkdown(text: string, lang: 'vi' | 'en'): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const isRule = (l: string) => /^={10,}\s*$/.test(l);
  const rules = lines.flatMap((l, i) => (isRule(l) ? [i] : []));
  // Khối: [đầu] ==== TIẾNG VIỆT ==== [vi] ==== ENGLISH ==== [en]
  if (rules.length < 4) return text;
  const head = lines.slice(0, rules[0]);
  const body = lang === 'en' ? lines.slice(rules[3] + 1) : lines.slice(rules[1] + 1, rules[2]);
  const rawTitle = (lang === 'en' ? head[1] : head[0])?.trim() ?? '';
  // "END USER LICENSE AGREEMENT — PIEM" → "End user license agreement — PiEm"
  const title = rawTitle
    .toLocaleLowerCase('vi')
    .replace(/^\p{L}/u, (c) => c.toLocaleUpperCase('vi'))
    .replace(/\bpiem\b/gi, 'PiEm');
  const versionLine = head.find((l) => /Phiên bản|Version/.test(l)) ?? '';
  const enAt = versionLine.indexOf('Version');
  const version = (lang === 'en' ? versionLine.slice(enAt) : versionLine.slice(0, enAt).replace(/\s*·\s*$/, '')).trim();

  const out = [`# ${title}`, '', version, ''];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(para.join(' '), '');
    para = [];
  };
  for (const raw of body) {
    const l = raw.trim();
    if (!l) {
      flush();
      continue;
    }
    if (/^\d+\.\s+\S/.test(l) && l === l.toLocaleUpperCase('vi') && !para.length) {
      // "7. KHÔNG BẢO ĐẢM" → "7. Không bảo đảm" (giữ nguyên chữ viết tắt như EULA).
      const heading = l.replace(/^(\d+\.\s+)(\S)(.*)$/, (_, n: string, c: string, rest: string) =>
        n + c + rest.replace(/\p{L}+/gu, (w) => (w === 'EULA' || w === 'PIEM' ? w : w.toLocaleLowerCase('vi'))),
      );
      out.push(`## ${heading}`, '');
      continue;
    }
    para.push(l);
  }
  flush();
  return out.join('\n');
}

/** Đường dẫn trang giấy phép phần mềm (danh sách thành phần mã nguồn mở, xem pages/Licenses.tsx). */
export const LICENSES_PATH = '/licenses';

/** Menu bên trái của các trang pháp lý (dùng chung với trang giấy phép phần mềm). */
export function LegalNav({ active }: { active: LegalDoc | 'licenses' }) {
  return (
    <nav className="lp-legal-nav" aria-label={t('Pháp lý')}>
      <p className="lp-eyebrow">{t('Pháp lý')}</p>
      {LEGAL_PAGES.map((p) => (
        <Link key={p.doc} to={p.path} className={p.doc === active ? 'active' : ''}>
          {t(p.label)}
        </Link>
      ))}
      <Link to={LICENSES_PATH} className={active === 'licenses' ? 'active' : ''}>
        {t('Giấy phép phần mềm')}
      </Link>
    </nav>
  );
}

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
        <LegalNav active={doc} />
        <article className="lp-legal-body">
          {error ? (
            <p className="lp-muted">{t('Không tải được tài liệu. Hãy thử tải lại trang.')}</p>
          ) : text === null ? (
            <p className="lp-muted">{t('Đang tải…')}</p>
          ) : doc === 'eula' ? (
            <Markdown source={eulaToMarkdown(text, lang === 'en' ? 'en' : 'vi')} />
          ) : (
            <Markdown source={text} />
          )}
        </article>
      </div>
    </section>
  );
}
