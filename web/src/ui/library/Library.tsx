// Thư viện: màn hình chính của app — thanh bên (Khoá học · Bài hát · Tutor · Cài đặt) và các trang nội dung.
// Chọn một bài học / bài hát / tầng Tutor thì App ẩn thư viện và mở màn đàn (PlayContext cho biết đang học gì và quay
// về đâu). Trên điện thoại, cùng menu bên trái mở bằng nút menu ở góc trên.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CourseId } from '../../learn/courses';
import type { NoteNameSettings } from '../../learn/notes';
import type { Text } from '../../learn/text';
import type { Trainer } from '../../learn/Trainer';
import { getActiveCampaign, type Campaign, type NotificationAction } from '../../account/api';
import { useInbox } from '../../notify/store';
import { InboxPanel, UnreadBadge } from '../InboxPanel';
import { useSession } from '../../account/session';
import { t, type MsgKey } from '../../i18n';
import { daysLeft, getLicenseState, has, useLicense } from '../../license/entitlements';
import { launchPromptDecision } from '../../license/upgrade';
import { ContentError, contentStore, useContentVersion } from '../../content/store';
import { songMeta, isSongStep } from '../../learn/songs';
import { isProStep } from '../../license/content';
import { planLabel, UpgradeSheet } from '../../license/UpgradeSheet';
import { CourseHome, CoursePage, LessonPage } from './CoursePages';
import { SongPage, SongsPage } from './SongPages';
import { TutorPage, TutorSongPage } from './TutorPages';
import { IconBell, IconClass, IconClose, IconCompose, IconCourses, IconCrown, IconMenu, IconPiano, IconSettings, IconSongs, IconTutor, IconUser } from './icons';
import { AccountModal } from '../AccountModal';
import { ClassDetailPage, ClassesPage } from './ClassesPage';
import { CampaignModal } from '../CampaignModal';
import { isAndroid } from '../../platform';
import './library.css';
import './mobile.css';

export type Route =
  | { tab: 'courses'; course?: CourseId; lesson?: string }
  | { tab: 'songs'; song?: string }
  | { tab: 'tutor'; song?: string }
  | { tab: 'classes'; classId?: string }
  | { tab: 'settings' };

export interface PlayStep {
  step: string;
  mode?: 'practice' | 'challenge';
}

/** Đang học gì từ thư viện: chuỗi hoạt động (bài học, các tầng Tutor…), đang ở hoạt động nào, xong thì về đâu. */
export interface PlayContext {
  label: Text;
  sub?: Text;
  back: Route;
  steps: PlayStep[];
  index: number;
  /** Thuộc gói Pro (bài học trong chương Pro), ngoài việc xét từng hoạt động. */
  pro?: boolean;
}

export interface LibraryActions {
  play(ctx: PlayContext): void;
  session(): void;
  openFile(file: File): void;
  freePlay(): void;
  compose(): void;
  /** Dạy trực tiếp (giáo viên phát) / xem giáo viên dạy (học trò) — đóng thư viện, sang màn đàn. */
  live(classId: string, className: string, role: 'teacher' | 'student'): void;
}

export interface LibraryNav {
  go(route: Route): void;
  actions: LibraryActions;
  /** Mở bảng nâng cấp (lý do bị chặn nếu có). */
  upgrade(reason?: string | null): void;
  /** Mở hộp thoại đăng nhập / tài khoản. */
  signIn?(): void;
  /** Nội dung Pro mà chưa có quyền (để hiện ổ khoá). */
  locked(pro: boolean): boolean;
  trainer: Trainer;
  names: NoteNameSettings;
}

const ROUTE_KEY = 'piem.library.route';

export function loadRoute(): Route {
  try {
    const r = JSON.parse(localStorage.getItem(ROUTE_KEY) ?? 'null') as Route | null;
    if (r && ['courses', 'songs', 'tutor', 'classes', 'settings'].includes(r.tab)) return r;
  } catch {
    // hỏng → mặc định
  }
  return { tab: 'courses' };
}

export function saveRoute(r: Route): void {
  try {
    localStorage.setItem(ROUTE_KEY, JSON.stringify(r));
  } catch {
    // không lưu được thì thôi
  }
}

interface LibraryProps {
  route: Route;
  onRoute: (r: Route) => void;
  trainer: Trainer;
  names: NoteNameSettings;
  actions: LibraryActions;
  /** Trang Cài đặt (App dựng SettingsPanel dạng trang). */
  settings: ReactNode;
  hasUpdate: boolean;
  /** Có bài đang mở ở màn đàn → hiện "Quay lại đàn". */
  resume: { label: string; run: () => void } | null;
}

const TABS: { tab: Route['tab']; label: MsgKey; icon: (p: { size?: number }) => ReactNode }[] = [
  { tab: 'courses', label: 'Khoá học', icon: IconCourses },
  { tab: 'songs', label: 'Bài hát', icon: IconSongs },
  { tab: 'tutor', label: 'Tutor', icon: IconTutor },
  { tab: 'classes', label: 'Lớp học', icon: IconClass },
  { tab: 'settings', label: 'Cài đặt', icon: IconSettings },
];

/** Mỗi chiến dịch hiện nhiều nhất một lần trong khoảng này (và một lần mỗi lần mở app, kể cả khi quay lại Thư viện). */
const CAMPAIGN_MIN_GAP_MS = 24 * 3600 * 1000;
let campaignShownThisLaunch = false;

export function Library({ route, onRoute, trainer, names, actions, settings, hasUpdate, resume }: LibraryProps) {
  const mainRef = useRef<HTMLElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [upgrade, setUpgrade] = useState<{ reason: string | null; then?: () => void; initialPromoCode?: string | null } | null>(null);
  const [activeCampaign, setActiveCampaign] = useState<Campaign | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountIntent, setAccountIntent] = useState<'signin' | 'signup'>('signin');
  const [inboxOpen, setInboxOpen] = useState(false);
  const inbox = useInbox();
  const session = useSession();
  const lic = useLicense();
  // Mọi lượt chơi từ thư viện đi qua đây: có hoạt động Pro mà chưa có quyền → bảng nâng cấp (dùng thử xong thì chạy tiếp).
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useContentVersion();

  // Popup khuyến mãi: không hiện cho người đã lên Pro; nhường bảng nâng cấp lúc mở app (hiện cái đó thì thôi khuyến
  // mãi lần này); mỗi chiến dịch hiện nhiều nhất một lần mỗi 24 giờ và một lần mỗi lần mở app.
  useEffect(() => {
    if (campaignShownThisLaunch || getLicenseState().plan === 'pro') return;
    let mounted = true;
    void launchPromptDecision.then((upgradeShown) => {
      if (upgradeShown || !mounted || campaignShownThisLaunch || getLicenseState().plan === 'pro') return;
      return getActiveCampaign()
        .then((res) => {
          if (!mounted || !res.campaign || campaignShownThisLaunch || getLicenseState().plan === 'pro') return;
          const camp = res.campaign;
          try {
            const now = Date.now();
            const dismissedUntil = Number(localStorage.getItem(`piem.campaign_dismissed_until_${camp.id}`));
            const lastShown = Number(localStorage.getItem(`piem.campaign_shown_${camp.id}`));
            if ((dismissedUntil && dismissedUntil > now) || (lastShown && now - lastShown < CAMPAIGN_MIN_GAP_MS)) return;
            localStorage.setItem(`piem.campaign_shown_${camp.id}`, String(now));
          } catch {
            // ignore
          }
          campaignShownThisLaunch = true;
          setActiveCampaign(camp);
        })
        .catch(() => {
          // lỗi mạng hoặc offline -> không hiện popup
        });
    });
    return () => {
      mounted = false;
    };
  }, []);
  const gated = useMemo<LibraryActions>(() => {
    const play = async (ctx: PlayContext): Promise<void> => {
      if ((ctx.pro || ctx.steps.some((s) => isProStep(s.step))) && !has('learn.pro')) {
        setUpgrade({ reason: t('Bài này thuộc gói Pro. Dùng thử miễn phí hoặc nâng cấp để học tiếp.'), then: () => void play(ctx) });
        return;
      }
      // Nốt nhạc của các bài hát trong chuỗi: tải trước khi vào màn đàn (máy chủ kiểm quyền với bài Pro).
      const packs = ctx.steps.filter((s) => isSongStep(s.step)).map((s) => songMeta(s.step)?.pack).filter((p): p is string => !!p);
      if (packs.some((p) => !contentStore.hasPack(p))) {
        setLoading(true);
        try {
          await contentStore.ensure(packs);
        } catch (err) {
          if (err instanceof ContentError && (err.kind === 'locked' || err.kind === 'signin')) {
            setUpgrade({ reason: err.message, then: () => void play(ctx) });
          } else setNotice(err instanceof Error ? err.message : String(err));
          return;
        } finally {
          setLoading(false);
        }
      }
      actions.play(ctx);
    };
    return { ...actions, play: (ctx) => void play(ctx) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, lic]);
  const nav: LibraryNav = {
    go: onRoute,
    actions: gated,
    trainer,
    names,
    upgrade: (reason) => setUpgrade({ reason: reason ?? null }),
    signIn: () => setAccountOpen(true),
    locked: (pro) => pro && !has('learn.pro'),
  };

  // Nút trong một thông báo (mã do máy chủ kiểm tra; mã không còn tồn tại thì trang tương ứng báo "Không tìm thấy").
  const runAction = (a: NotificationAction): void => {
    switch (a.kind) {
      case 'url':
        window.open(a.url, '_blank', 'noopener,noreferrer');
        break;
      case 'upgrade':
        setUpgrade({ reason: null, initialPromoCode: a.promoCode ?? null });
        break;
      case 'course':
        onRoute({ tab: 'courses', course: a.id as CourseId });
        break;
      case 'lesson':
        onRoute({ tab: 'courses', lesson: a.id });
        break;
      case 'song':
        onRoute({ tab: 'songs', song: a.id });
        break;
      case 'class':
        onRoute({ tab: 'classes', classId: a.id });
        break;
      case 'classes':
        onRoute({ tab: 'classes' });
        break;
      case 'settings':
        onRoute({ tab: 'settings' });
        break;
    }
  };

  // Đổi trang → cuộn lên đầu.
  const key = JSON.stringify(route);
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
    setMenuOpen(false);
  }, [key]);

  let page: ReactNode;
  switch (route.tab) {
    case 'courses':
      page = route.lesson ? <LessonPage nav={nav} lessonId={route.lesson} /> : route.course ? <CoursePage nav={nav} courseId={route.course} /> : <CourseHome nav={nav} />;
      break;
    case 'songs':
      page = route.song ? <SongPage nav={nav} songId={route.song} /> : <SongsPage nav={nav} />;
      break;
    case 'tutor':
      page = route.song ? <TutorSongPage nav={nav} songId={route.song} /> : <TutorPage nav={nav} />;
      break;
    case 'classes':
      page = route.classId ? <ClassDetailPage nav={nav} classId={route.classId} /> : <ClassesPage nav={nav} />;
      break;
    case 'settings':
      page = (
        <div className="lib-settings">
          <header className="lib-head">
            <h1>{t('Cài đặt')}</h1>
            <p className="lib-lead">{t('Ngôn ngữ, tài khoản, tiến độ học, nội dung bài học và cập nhật.')}</p>
            <p className="lib-settings-hint">{t('Cài đặt về đàn (camera, tên nốt, bản nhạc, đàn MIDI, micro, âm thanh) nằm ở nút ⚙ trong màn đàn.')}</p>
          </header>
          {settings}
        </div>
      );
      break;
  }

  const user = session.status === 'signedIn' ? session.user : null;

  return (
    <div className={`library${menuOpen ? ' menu-open' : ''}`}>
      <button type="button" className="lib-menu-btn" aria-label={menuOpen ? 'Đóng menu' : 'Mở menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
        {menuOpen ? <IconClose size={20} /> : <IconMenu size={20} />}
      </button>
      <button type="button" className="lib-menu-backdrop" aria-label="Đóng menu" tabIndex={menuOpen ? 0 : -1} onClick={() => setMenuOpen(false)} />
      <aside className="lib-side" aria-label={t('Điều hướng')}>
        <div className="lib-brand">
          <span className="lib-logo" aria-hidden>
            <IconPiano size={18} />
          </span>
          <span>PiEm</span>
        </div>
        <nav className="lib-nav">
          {TABS.slice(0, 4).map(({ tab, label, icon: Icon }) => (
            <button key={tab} type="button" className={`lib-nav-item${route.tab === tab ? ' active' : ''}`} onClick={() => onRoute({ tab } as Route)}>
              <Icon />
              <span>{t(label)}</span>
            </button>
          ))}
        </nav>
        <div className="lib-nav-group">{t('Công cụ')}</div>
        <nav className="lib-nav">
          {resume ? (
            <button type="button" className="lib-nav-item" onClick={resume.run} title={resume.label}>
              <IconPiano />
              <span>{t('Quay lại đàn')}</span>
            </button>
          ) : (
            <button type="button" className="lib-nav-item" onClick={actions.freePlay}>
              <IconPiano />
              <span>{t('Đàn tự do')}</span>
            </button>
          )}
          {/* Sáng tác chỉ có trên máy tính (Android bỏ chế độ này). */}
          {!isAndroid && (
            <button type="button" className="lib-nav-item" onClick={actions.compose}>
              <IconCompose />
              <span>{t('Sáng tác')}</span>
            </button>
          )}
        </nav>
        <div className="lib-side-fill" />
        <button type="button" className={`lib-plan ${lic.plan}`} onClick={() => setUpgrade({ reason: null })}>
          <IconCrown size={18} />
          <span>
            <b>{t(planLabel(lic.plan))}</b>
            <small>
              {lic.plan === 'trial'
                ? t('Còn {n} ngày', { n: daysLeft(lic) })
                : lic.plan === 'pro'
                  ? t('Cảm ơn bạn!')
                  : lic.enforced
                    ? t('Nâng cấp PiEm Pro')
                    : t('Bản xem trước · mọi nội dung đang mở')}
            </small>
          </span>
        </button>
        <nav className="lib-nav">
          <button type="button" className={`lib-nav-item${inboxOpen ? ' active' : ''}`} onClick={() => setInboxOpen(true)}>
            <IconBell />
            <span>{t('Thông báo')}</span>
            <UnreadBadge n={inbox.unread} />
          </button>
          {/* Tài khoản trên Cài đặt; không có nút Đăng ký riêng — hộp đăng nhập có tab Đăng ký. */}
          <button type="button" className="lib-nav-item lib-account" onClick={() => { setAccountIntent('signin'); setAccountOpen(true); }}>
            <IconUser />
            <span>{user ? (user.name ?? user.email) : t('Đăng nhập')}</span>
          </button>
          <button type="button" className={`lib-nav-item${route.tab === 'settings' ? ' active' : ''}`} onClick={() => onRoute({ tab: 'settings' })}>
            <IconSettings />
            <span>{t('Cài đặt')}</span>
            {hasUpdate && <i className="lib-dot" aria-label={t('Có bản cập nhật')} />}
          </button>
        </nav>
      </aside>
      {/* Điện thoại: thanh trên (gói, cài đặt, tài khoản) — thanh dưới chỉ còn 5 mục. Desktop ẩn (CSS). */}
      <header className="lib-appbar">
        <div className="lib-appbar-brand">
          <span className="lib-logo" aria-hidden>
            <IconPiano size={16} />
          </span>
          <span>PiEm</span>
        </div>
        <button type="button" className={`lib-appbar-btn lib-appbar-plan ${lic.plan}`} onClick={() => setUpgrade({ reason: null })} aria-label={t(planLabel(lic.plan))} title={t(planLabel(lic.plan))}>
          <IconCrown size={20} />
        </button>
        <button type="button" className={`lib-appbar-btn${inboxOpen ? ' active' : ''}`} onClick={() => setInboxOpen(true)} aria-label={t('Thông báo')}>
          <IconBell size={22} />
          <UnreadBadge n={inbox.unread} />
        </button>
        <button type="button" className={`lib-appbar-btn${route.tab === 'settings' ? ' active' : ''}`} onClick={() => onRoute({ tab: 'settings' })} aria-label={t('Cài đặt')}>
          <IconSettings size={22} />
          {hasUpdate && <i className="lib-dot" aria-label={t('Có bản cập nhật')} />}
        </button>
        <button type="button" className="lib-appbar-btn lib-appbar-avatar" onClick={() => { setAccountIntent('signin'); setAccountOpen(true); }} aria-label={user ? (user.name ?? user.email) : t('Đăng nhập')}>
          {user ? <span>{(user.name ?? user.email).trim().charAt(0).toUpperCase()}</span> : <IconUser size={20} />}
        </button>
      </header>
      <main className="lib-main" ref={mainRef}>
        {/* Banner cảnh báo gói Pro/Trial sắp hết hạn trong vòng 3 ngày. Gói Trọn đời không có ngày hết hạn (expires null →
            daysLeft 0) nên phải có expires mới hiện. Nằm trong lib-main (dính ở đầu) để không chen thêm ô vào lưới. */}
        {(lic.plan === 'pro' || lic.plan === 'trial') && lic.expires !== null && daysLeft(lic) <= 3 && daysLeft(lic) >= 0 && (
          <div className={`lib-expiry-banner${daysLeft(lic) <= 1 ? ' urgent' : ''}`} role="alert">
            <span>
              {daysLeft(lic) === 0
                ? t('Gói {plan} hết hạn hôm nay — gia hạn để không mất quyền truy cập.', { plan: t(planLabel(lic.plan)) })
                : t('Gói {plan} sắp hết hạn trong {n} ngày — gia hạn để không mất quyền truy cập.', { plan: t(planLabel(lic.plan)), n: daysLeft(lic) })}
            </span>
            <button type="button" className="lib-expiry-renew" onClick={() => setUpgrade({ reason: null })}>
              {t('Gia hạn ngay')}
            </button>
          </div>
        )}
        <div className="lib-page">{page}</div>
      </main>
      <nav className="lib-tabbar" aria-label={t('Điều hướng')}>
        {TABS.filter(({ tab }) => tab !== 'settings').map(({ tab, label, icon: Icon }) => (
          <button key={tab} type="button" className={route.tab === tab ? 'active' : ''} onClick={() => onRoute({ tab } as Route)}>
            <i className="lib-tab-pill">
              <Icon size={22} />
            </i>
            <span>{t(label)}</span>
          </button>
        ))}
        <button type="button" onClick={resume ? resume.run : actions.freePlay}>
          <i className="lib-tab-pill">
            <IconPiano size={22} />
          </i>
          <span>{t('Đàn')}</span>
        </button>
      </nav>
      {upgrade && (
        <UpgradeSheet
          reason={upgrade.reason}
          initialPromoCode={upgrade.initialPromoCode}
          onUnlocked={upgrade.then}
          onSignIn={() => {
            setUpgrade(null);
            setAccountOpen(true);
          }}
          onClose={() => setUpgrade(null)}
        />
      )}
      {activeCampaign && (
        <CampaignModal
          campaign={activeCampaign}
          onClose={() => setActiveCampaign(null)}
          onUpgrade={(promoCode) => {
            setActiveCampaign(null);
            setUpgrade({ reason: null, initialPromoCode: promoCode });
          }}
        />
      )}
      {inboxOpen && (
        <InboxPanel
          onClose={() => setInboxOpen(false)}
          onAction={runAction}
          onSignIn={() => {
            setInboxOpen(false);
            setAccountIntent('signin');
            setAccountOpen(true);
          }}
        />
      )}
      {accountOpen && (
        <AccountModal
          initialIntent={accountIntent}
          onClose={() => setAccountOpen(false)}
          onOpenSettings={() => {
            setAccountOpen(false);
            onRoute({ tab: 'settings' });
          }}
        />
      )}
      {(notice || loading) && (
        <div className={`lib-notice${loading ? ' loading' : ''}`} role="status">
          <span>{loading ? t('Đang tải bài…') : notice}</span>
          {!loading && (
            <button type="button" className="lib-btn small" onClick={() => setNotice(null)}>
              {t('Đóng')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
