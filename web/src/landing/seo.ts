// Thẻ SEO trong <head> của landing (SPA): title, description, og:*, canonical, JSON-LD. Landing.tsx gọi setPageMeta mỗi
// lần đổi trang; trang nào có dữ liệu cấu trúc (FAQ, ứng dụng) thì gọi useJsonLd — gỡ thẻ khi rời trang.
import { useEffect } from 'react';
import { getLang } from '../i18n';
import { SITE_URL } from './routes';

function headTag<T extends HTMLElement>(selector: string, create: () => T): T {
  let el = document.head.querySelector<T>(selector);
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  return el;
}

function setMetaTag(attr: 'name' | 'property', key: string, content: string): void {
  headTag(`meta[${attr}="${key}"]`, () => {
    const m = document.createElement('meta');
    m.setAttribute(attr, key);
    return m;
  }).content = content;
}

/** Đặt title, description, og:title / og:description / og:url và link canonical. `path` null (trang chia sẻ, 404):
 *  bỏ canonical. */
export function setPageMeta(title: string, description: string, path: string | null): void {
  document.title = title;
  setMetaTag('name', 'description', description);
  setMetaTag('property', 'og:title', title);
  setMetaTag('property', 'og:description', description);
  const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (path === null) {
    canonical?.remove();
    document.head.querySelector('meta[property="og:url"]')?.remove();
    return;
  }
  const url = SITE_URL + path;
  setMetaTag('property', 'og:url', url);
  headTag('link[rel="canonical"]', () => {
    const l = document.createElement('link');
    l.rel = 'canonical';
    return l;
  }).href = url;
}

/** Chèn một khối JSON-LD vào <head> khi component đang hiện; gỡ khi rời trang hoặc dữ liệu đổi. */
export function useJsonLd(data: object | null): void {
  const json = data ? JSON.stringify(data) : '';
  useEffect(() => {
    if (!json) return;
    const s = document.createElement('script');
    s.type = 'application/ld+json';
    s.text = json;
    document.head.appendChild(s);
    return () => s.remove();
  }, [json]);
}

/** JSON-LD FAQPage từ danh sách câu hỏi / trả lời (đã dịch theo ngôn ngữ đang chọn). */
export function faqLd(items: { q: string; a: string }[]): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: getLang(),
    mainEntity: items.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
}

/** JSON-LD SoftwareApplication của app PiEm (trang chủ, trang Tải app). Chỉ thông tin có thật: miễn phí để bắt đầu,
 *  ba hệ điều hành; không có điểm đánh giá. */
export function appLd(description: string): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'PiEm',
    url: SITE_URL + '/',
    image: SITE_URL + '/icons/icon-256.png',
    description,
    applicationCategory: 'EducationalApplication',
    operatingSystem: 'Windows 10, Windows 11, macOS, Android',
    inLanguage: ['vi', 'en'],
    downloadUrl: SITE_URL + '/download',
    offers: { '@type': 'Offer', price: 0, priceCurrency: 'VND' },
  };
}
