import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BarChart3, CircleHelp, ClipboardCheck, HeartPulse, House, Inbox, LogOut, Menu, MessageSquareText, PanelLeftClose, PanelLeftOpen, Search, ShieldAlert, ShieldCheck, Sprout, Tags, Upload, UsersRound, X, School, NotebookPen, Lightbulb, Megaphone, UserCog, FileClock, Building2, Contact, ScrollText, Database, BookMarked, Bookmark, CircleUserRound } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import SkipLink from './SkipLink.jsx';
import BrandLogo from './BrandLogo.jsx';
import ContextSwitcher from './ContextSwitcher.jsx';
import CanonicalErrorAlert from './CanonicalErrorAlert.jsx';
import RenderErrorBoundary from './RenderErrorBoundary.js';
import Button from './ui/button.jsx';
import ThemeSwitcher from './ui/theme-switcher.jsx';
import LanguageSwitcher from './ui/language-switcher.jsx';
import { formatUserBadgeName } from './ui/display-hygiene.js';
import { useModalFocus } from './ui/use-modal-focus.js';
import { useExitAnimation } from './ui/use-exit-animation.js';
import { getEducationCapabilities } from '../api/education-model.js';
import { mayOpenOrgPage, offersOrgPage } from '../auth/page-access.js';
import { teaches } from '../pages/dashboard-model.js';
import { GLOSSARY_VI } from '../i18n/vi.js';
import { t } from '../i18n/locale.js';
import { orgIdFromPath } from '../features/workspace-path.js';
import NotificationsProvider, { useNotifications } from '../features/notifications/NotificationsProvider.jsx';
import NavGroup from './NavGroup.jsx';
import NotificationBell, { MenuCount } from '../features/notifications/NotificationBell.jsx';

const SIDEBAR_COLLAPSE_KEY = 'learnloop.sidebarCollapsed';

function readSidebarCollapsed() {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

// The tabs shown inside "Hồ sơ & kỹ năng".
const PROFILE_TABS = /^\/growth\/(profile|goals|skills|gap-analysis|roadmap|skill-checks)(\/|$)/u;

export default function AppShell() {
  return <NotificationsProvider><Shell /></NotificationsProvider>;
}

function Shell() {
  const { summary } = useNotifications();
  const { user, platformRoles = [], orgContexts = [], activeOrganizationPublicId, setActiveOrganizationPublicId, message, logout } = useAuth();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => (typeof window === 'undefined' ? false : readSidebarCollapsed()));
  const drawerRef = useRef(null);
  const drawerBackdropRef = useRef(null);
  const drawerCloseRef = useRef(null);
  const drawerTriggerRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();
  const profileArea = PROFILE_TABS.test(location.pathname) ? 'page' : undefined;

  const activeContext = orgContexts.find((context) => context.organizationPublicId === activeOrganizationPublicId) || null;
  const activeRoles = (activeContext?.roles || []).map((role) => String(role).toLowerCase());
  const mayOpen = (page) => mayOpenOrgPage(page, activeRoles);
  const isOrgAdminApproved = orgContexts.some(
    (context) => context.organizationPublicId === activeOrganizationPublicId
      && context.organizationStatus === 'approved'
      && context.roles?.includes('org_admin'),
  );
  const isPlatformModerator = platformRoles.includes('platform_moderator');
  const isPlatformAdmin = (platformRoles || []).some((role) => String(role).toLowerCase() === 'platform_admin');
  const educationCaps = getEducationCapabilities(activeContext?.roles || []);
  // Only learners can send feedback; someone who sent some earlier keeps the way back to it.
  const showMyFeedback = summary.sentFeedback || location.pathname.startsWith('/me/feedback-cases')
    || orgContexts.some((context) => context.roles?.some((role) => String(role).toLowerCase() === 'learner'));
  // Staff work with proposals; anyone else only once one is in their charge.
  const showProposals = mayOpen('proposals') && (teaches(activeRoles) || activeRoles.includes('org_admin')
    || summary.proposalOrganizations?.includes(activeOrganizationPublicId));
  const showAnalytics = offersOrgPage('analytics', activeContext);
  const showOutcomes = educationCaps.canViewYswd && offersOrgPage('improvements', activeContext);
  // An employer with nothing shared has no page here, so the section itself is left out.
  const showOrgSection = !(activeRoles.length === 1 && activeRoles[0] === 'employer') || showAnalytics || showOutcomes;
  const encodedActiveOrgId = activeOrganizationPublicId ? encodeURIComponent(activeOrganizationPublicId) : null;
  const waitingHere = summary.casesWaiting.find((item) => item.organizationPublicId === activeOrganizationPublicId)?.total ?? 0;
  const feedbackCount = <MenuCount count={summary.feedbackUpdates} label={t('{count} cập nhật mới', { count: summary.feedbackUpdates })} />;
  const casesCount = <MenuCount count={waitingHere} label={t('{count} đang chờ bạn', { count: waitingHere })} />;
  // Someone with work to do here sees that first; their own pages fold away until asked for.
  const hasWork = isPlatformAdmin || isPlatformModerator || activeRoles.some((role) => role !== 'learner');
  const userLabel = formatUserBadgeName(user?.displayName);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  // Back, forward, deep links and reloads can land on an organization page while another
  // workspace is selected: follow the address, so the header never mislabels the data.
  // A layout effect runs before the page's own effects, so switching (which cancels organization
  // requests) cannot cancel the requests that page is about to send.
  useLayoutEffect(() => {
    const pageOrg = orgIdFromPath(location.pathname);
    if (pageOrg && pageOrg !== activeOrganizationPublicId && orgContexts.some((ctx) => ctx.organizationPublicId === pageOrg)) {
      setActiveOrganizationPublicId(pageOrg);
    }
  }, [location.pathname, orgContexts.length]);

  useModalFocus(drawerOpen, drawerRef, () => setDrawerOpen(false), {
    initialFocusRef: drawerCloseRef,
    returnFocusRef: drawerTriggerRef,
  });
  useExitAnimation(drawerOpen, drawerBackdropRef, drawerRef);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    // The drawer is hidden by CSS from 1024px, so it must not keep holding focus there.
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => { if (desktop.matches) setDrawerOpen(false); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    desktop.addEventListener('change', closeOnDesktop);
    return () => {
      document.body.style.overflow = previousOverflow;
      desktop.removeEventListener('change', closeOnDesktop);
    };
  }, [drawerOpen]);

  function openDrawer(event) {
    drawerTriggerRef.current = event.currentTarget;
    setDrawerOpen(true);
  }

  function toggleCollapsed() {
    setCollapsed((current) => {
      const next = !current;
      try { window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  }

  async function handleLogout(allDevices = false) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await logout({ allDevices });
    } catch (logoutError) {
      setError(logoutError);
    } finally {
      setBusy(false);
      navigate('/login', { replace: true });
    }
  }

  return (
    <div className="app-shell">
      <SkipLink />
      <aside className={`app-sidebar ${collapsed ? 'is-collapsed' : ''}`} aria-label={t('Thanh điều hướng chính')}>
        <div className="app-sidebar-brand">
          <Link to="/app" aria-label={t('Trang chủ LearnLoop')} className="no-underline">
            <BrandLogo compact={collapsed} />
          </Link>
          <button
            type="button"
            className="sidebar-collapse-btn"
            aria-label={collapsed ? t('Mở rộng thanh điều hướng') : t('Thu gọn thanh điều hướng')}
            title={collapsed ? t('Mở rộng menu') : t('Thu gọn menu')}
            onClick={toggleCollapsed}
          >
            {collapsed ? <PanelLeftOpen size={16} aria-hidden="true" /> : <PanelLeftClose size={16} aria-hidden="true" />}
          </button>
        </div>
        <nav aria-label={t('Điều hướng không gian làm việc')}>
          <div className="sidebar-nav">
            <div className="sidebar-group">
              <p className="sidebar-group-title">{t('Tổng quan')}</p>
              <NavLink className="sidebar-link" to="/app" end title={t('Trang chủ')} data-tour-anchor="app.home">
                <House size={16} aria-hidden="true" />
                <span>{t('Trang chủ')}</span>
              </NavLink>
              <NavLink className="sidebar-link" to="/community" title={t('Cộng đồng học tập')} data-tour-anchor="app.community">
                <UsersRound size={16} aria-hidden="true" />
                <span>{t('Cộng đồng học tập')}</span>
              </NavLink>
            </div>

            {encodedActiveOrgId && showOrgSection && (
              <NavGroup id="org" title={t('Tổ chức hiện tại')}>
                {mayOpen('feedback') && (
                  <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/support/feedback`} title={t('Gửi phản hồi an toàn')} data-tour-anchor="support.feedback">
                    <MessageSquareText size={16} aria-hidden="true" />
                    <span>{t('Gửi phản hồi an toàn')}</span>
                  </NavLink>
                )}
                {mayOpen('cases') && (
                  <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/support/cases`} title={t('Hàng đợi hỗ trợ')} data-tour-anchor="support.case_queue">
                    <Inbox size={16} aria-hidden="true" />
                    <span>{t('Hàng đợi hỗ trợ')}</span>
                    {casesCount}
                  </NavLink>
                )}
                {mayOpen('evidence') && (
                  <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/reviews/evidence`} title={t('Duyệt minh chứng')} data-tour-anchor="organization.evidence_review">
                    <ClipboardCheck size={16} aria-hidden="true" />
                    <span>{t('Duyệt minh chứng')}</span>
                  </NavLink>
                )}
                {mayOpen('journals') && (
                    <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/shared-journals`} title={t('Nhật ký được chia sẻ')} data-tour-anchor="support.shared_journals">
                      <NotebookPen size={16} aria-hidden="true" />
                      <span>{t('Nhật ký được chia sẻ')}</span>
                    </NavLink>
                )}
                {showAnalytics && (
                  <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/education/analytics`} title={t('Phân tích giáo dục')} data-tour-anchor="education.analytics">
                    <BarChart3 size={16} aria-hidden="true" />
                    <span>{t('Phân tích giáo dục')}</span>
                  </NavLink>
                )}
                {showProposals && (
                  <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/education/proposals`} title={t('Đề xuất cải tiến')} data-tour-anchor="education.proposals">
                    <Lightbulb size={16} aria-hidden="true" />
                    <span>{t('Đề xuất cải tiến')}</span>
                  </NavLink>
                )}
                {showOutcomes && (
                  <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/education/you-said-we-did`} title={GLOSSARY_VI.yswd} data-tour-anchor="education.yswd">
                    <Megaphone size={16} aria-hidden="true" />
                    <span>{GLOSSARY_VI.yswd}</span>
                  </NavLink>
                )}
                {isOrgAdminApproved && (
                  <>
                    <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/admin/members`} title={t('Thành viên tổ chức')} data-tour-anchor="organization.direct_assignment">
                      <UserCog size={16} aria-hidden="true" />
                      <span>{t('Thành viên tổ chức')}</span>
                    </NavLink>
                    <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/admin/education-structure`} title={t('Cơ cấu đào tạo')} data-tour-anchor="education.structure">
                      <School size={16} aria-hidden="true" />
                      <span>{t('Cơ cấu đào tạo')}</span>
                    </NavLink>
                    <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/admin/audit-logs`} title={t('Kiểm toán tổ chức')} data-tour-anchor="organization.audit_logs">
                      <FileClock size={16} aria-hidden="true" />
                      <span>{t('Kiểm toán tổ chức')}</span>
                    </NavLink>
                  </>
                )}
              </NavGroup>
            )}

            {(isPlatformModerator || isPlatformAdmin) && (
              <NavGroup id="platform" title={t('Quản trị nền tảng')}>
                {platformRoles.includes('platform_moderator') && (
                  <NavLink className="sidebar-link" to="/platform-admin/moderation" title={t('Kiểm duyệt cộng đồng')} data-tour-anchor="platform.review">
                    <ShieldCheck size={16} aria-hidden="true" />
                    <span>{t('Kiểm duyệt cộng đồng')}</span>
                  </NavLink>
                )}
                {isPlatformAdmin && (
                  <>
                    <NavLink className="sidebar-link" to="/platform-admin/orgs" title={t('Tổ chức')} data-tour-anchor="platform.orgs">
                      <Building2 size={16} aria-hidden="true" />
                      <span>{t('Tổ chức')}</span>
                    </NavLink>
                    <NavLink className="sidebar-link" to="/platform-admin/users" title={t('Người dùng')} data-tour-anchor="platform.users">
                      <Contact size={16} aria-hidden="true" />
                      <span>{t('Người dùng')}</span>
                    </NavLink>
                    <NavLink className="sidebar-link" to="/platform-admin/audit-logs" title={t('Kiểm toán nền tảng')}>
                      <ScrollText size={16} aria-hidden="true" />
                      <span>{t('Kiểm toán nền tảng')}</span>
                    </NavLink>
                    <NavLink className="sidebar-link" to="/platform-admin/support-audit" title={t('Truy xuất ngoại lệ')} data-tour-anchor="platform.support_audit">
                      <ShieldAlert size={16} aria-hidden="true" />
                      <span>{t('Truy xuất ngoại lệ')}</span>
                    </NavLink>
                    <NavLink className="sidebar-link" to="/platform-admin/market/sources" title={t('Nguồn dữ liệu IT')} data-tour-anchor="platform.market_sources">
                      <Database size={16} aria-hidden="true" />
                      <span>{t('Nguồn dữ liệu IT')}</span>
                    </NavLink>
                    <NavLink className="sidebar-link" to="/platform-admin/market/imports" title={t('Nhập tệp CSV')} data-tour-anchor="platform.market_imports">
                      <Upload size={16} aria-hidden="true" />
                      <span>{t('Nhập dữ liệu CSV')}</span>
                    </NavLink>
                    <NavLink className="sidebar-link" to="/platform-admin/market/taxonomy" title={t('Quản trị kỹ năng & vai trò')} data-tour-anchor="platform.market_taxonomy">
                      <BookMarked size={16} aria-hidden="true" />
                      <span>{t('Quản trị kỹ năng')}</span>
                    </NavLink>
                  </>
                )}
              </NavGroup>
            )}

            <NavGroup id="growth" title={t('Phát triển cá nhân')} defaultOpen={!hasWork}>
              <Link className="sidebar-link" to="/growth/profile" aria-current={profileArea} title={t('Hồ sơ & kỹ năng')} data-tour-anchor="growth.career_goals">
                <Sprout size={16} aria-hidden="true" />
                <span>{t('Hồ sơ & kỹ năng')}</span>
              </Link>
              <NavLink className="sidebar-link" to="/growth/pulses" title={t('Check-in học tập')} data-tour-anchor="growth.pulses">
                <HeartPulse size={16} aria-hidden="true" />
                <span>{t('Check-in học tập')}</span>
              </NavLink>
              {showMyFeedback && (
                <NavLink className="sidebar-link" to="/me/feedback-cases" title={t('Phản hồi của tôi')} data-tour-anchor="support.my_cases">
                  <Inbox size={16} aria-hidden="true" />
                  <span>{t('Phản hồi của tôi')}</span>
                  {feedbackCount}
                </NavLink>
              )}
            </NavGroup>

            <NavGroup id="market" title={t('Thị trường IT')} defaultOpen={!hasWork}>
              <NavLink className="sidebar-link" to="/market/jobs" title={t('Việc làm IT')} data-tour-anchor="market.jobs">
                <Search size={16} aria-hidden="true" />
                <span>{t('Việc làm IT')}</span>
              </NavLink>
              <NavLink className="sidebar-link" to="/market/reports" title={t('Báo cáo thị trường')} data-tour-anchor="market.aggregate_insights">
                <BarChart3 size={16} aria-hidden="true" />
                <span>{t('Báo cáo thị trường')}</span>
              </NavLink>
              <NavLink className="sidebar-link" to="/market/taxonomy" title={t('Từ điển kỹ năng')} data-tour-anchor="market.taxonomy">
                <Tags size={16} aria-hidden="true" />
                <span>{t('Từ điển kỹ năng')}</span>
              </NavLink>
              <NavLink className="sidebar-link" to="/market/watchlists" title={t('Danh sách theo dõi')} data-tour-anchor="market.watchlists">
                <Bookmark size={16} aria-hidden="true" />
                <span>{t('Danh sách theo dõi')}</span>
              </NavLink>
            </NavGroup>

            <div className="sidebar-group">
              <p className="sidebar-group-title">{t('Tài khoản & hỗ trợ')}</p>
              <NavLink className="sidebar-link" to="/settings/account" title={t('Tài khoản & phiên')} data-tour-anchor="app.account">
                <CircleUserRound size={16} aria-hidden="true" />
                <span>{t('Tài khoản & phiên')}</span>
              </NavLink>
              <NavLink className="sidebar-link" to="/help" title={t('Trung tâm hướng dẫn')}>
                <CircleHelp size={16} aria-hidden="true" />
                <span>{t('Hướng dẫn')}</span>
              </NavLink>
            </div>
          </div>
        </nav>
      </aside>

      {drawerOpen && (
        <>
          <div ref={drawerBackdropRef} className="app-drawer-backdrop" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
          <div ref={drawerRef} id="mobile-nav-drawer" className="app-drawer" role="dialog" aria-modal="true" aria-label={t('Menu điều hướng')} tabIndex={-1}>
            <div className="app-sidebar-brand">
              <Link to="/app" onClick={() => setDrawerOpen(false)} className="no-underline">
                <BrandLogo />
              </Link>
              <button
                ref={drawerCloseRef}
                type="button"
                className="dialog-close"
                aria-label={t('Đóng menu')}
                onClick={() => setDrawerOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="px-2 pb-3 mb-2 border-b border-hairline flex flex-wrap items-center justify-between gap-2">
              <span className="w-full text-xs font-medium text-muted">{t('Giao diện')}</span>
              <LanguageSwitcher />
              <ThemeSwitcher />
            </div>
            <nav aria-label={t('Điều hướng di động')}>
              <div className="sidebar-nav">
                <div className="sidebar-group">
                  <p className="sidebar-group-title">{t('Tổng quan')}</p>
                  <NavLink className="sidebar-link" to="/app" end><House size={16} aria-hidden="true" /><span>{t('Trang chủ')}</span></NavLink>
                  <NavLink className="sidebar-link" to="/community"><UsersRound size={16} aria-hidden="true" /><span>{t('Cộng đồng học tập')}</span></NavLink>
                </div>
                {encodedActiveOrgId && showOrgSection && (
                  <NavGroup id="org" title={t('Tổ chức hiện tại')}>
                    {mayOpen('feedback') && <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/support/feedback`}><MessageSquareText size={16} aria-hidden="true" /><span>{t('Gửi phản hồi an toàn')}</span></NavLink>}
                    {mayOpen('cases') && <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/support/cases`}><Inbox size={16} aria-hidden="true" /><span>{t('Hàng đợi hỗ trợ')}</span>{casesCount}</NavLink>}
                    {mayOpen('evidence') && <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/reviews/evidence`}><ClipboardCheck size={16} aria-hidden="true" /><span>{t('Duyệt minh chứng')}</span></NavLink>}
                    {mayOpen('journals') && <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/shared-journals`}><NotebookPen size={16} aria-hidden="true" /><span>{t('Nhật ký được chia sẻ')}</span></NavLink>}
                    {showAnalytics && <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/education/analytics`}><BarChart3 size={16} aria-hidden="true" /><span>{t('Phân tích giáo dục')}</span></NavLink>}
                    {showProposals && <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/education/proposals`}><Lightbulb size={16} aria-hidden="true" /><span>{t('Đề xuất cải tiến')}</span></NavLink>}
                    {showOutcomes && <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/education/you-said-we-did`}><Megaphone size={16} aria-hidden="true" /><span>{GLOSSARY_VI.yswd}</span></NavLink>}
                    {isOrgAdminApproved && (
                      <>
                        <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/admin/members`}><UserCog size={16} aria-hidden="true" /><span>{t('Thành viên tổ chức')}</span></NavLink>
                        <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/admin/education-structure`}><School size={16} aria-hidden="true" /><span>{t('Cơ cấu đào tạo')}</span></NavLink>
                        <NavLink className="sidebar-link" to={`/orgs/${encodedActiveOrgId}/admin/audit-logs`}><FileClock size={16} aria-hidden="true" /><span>{t('Kiểm toán tổ chức')}</span></NavLink>
                      </>
                    )}
                  </NavGroup>
                )}

                {(isPlatformModerator || isPlatformAdmin) && (
                  <NavGroup id="platform" title={t('Quản trị nền tảng')}>
                    {isPlatformModerator && <NavLink className="sidebar-link" to="/platform-admin/moderation"><ShieldCheck size={16} aria-hidden="true" /><span>{t('Kiểm duyệt cộng đồng')}</span></NavLink>}
                    {isPlatformAdmin && (
                      <>
                        <NavLink className="sidebar-link" to="/platform-admin/orgs"><Building2 size={16} aria-hidden="true" /><span>{t('Tổ chức')}</span></NavLink>
                        <NavLink className="sidebar-link" to="/platform-admin/users"><Contact size={16} aria-hidden="true" /><span>{t('Người dùng')}</span></NavLink>
                        <NavLink className="sidebar-link" to="/platform-admin/audit-logs"><ScrollText size={16} aria-hidden="true" /><span>{t('Kiểm toán nền tảng')}</span></NavLink>
                        <NavLink className="sidebar-link" to="/platform-admin/support-audit"><ShieldAlert size={16} aria-hidden="true" /><span>{t('Truy xuất ngoại lệ')}</span></NavLink>
                        <NavLink className="sidebar-link" to="/platform-admin/market/sources"><Database size={16} aria-hidden="true" /><span>{t('Nguồn dữ liệu IT')}</span></NavLink>
                        <NavLink className="sidebar-link" to="/platform-admin/market/imports"><Upload size={16} aria-hidden="true" /><span>{t('Nhập dữ liệu CSV')}</span></NavLink>
                        <NavLink className="sidebar-link" to="/platform-admin/market/taxonomy"><BookMarked size={16} aria-hidden="true" /><span>{t('Quản trị kỹ năng')}</span></NavLink>
                      </>
                    )}
                  </NavGroup>
                )}

                <NavGroup id="growth" title={t('Phát triển cá nhân')} defaultOpen={!hasWork}>
                  <Link className="sidebar-link" to="/growth/profile" aria-current={profileArea}><Sprout size={16} aria-hidden="true" /><span>{t('Hồ sơ & kỹ năng')}</span></Link>
                  <NavLink className="sidebar-link" to="/growth/pulses"><HeartPulse size={16} aria-hidden="true" /><span>{t('Check-in học tập')}</span></NavLink>
                  {showMyFeedback && <NavLink className="sidebar-link" to="/me/feedback-cases"><Inbox size={16} aria-hidden="true" /><span>{t('Phản hồi của tôi')}</span>{feedbackCount}</NavLink>}
                </NavGroup>

                <NavGroup id="market" title={t('Thị trường IT')} defaultOpen={!hasWork}>
                  <NavLink className="sidebar-link" to="/market/jobs"><Search size={16} aria-hidden="true" /><span>{t('Việc làm IT')}</span></NavLink>
                  <NavLink className="sidebar-link" to="/market/reports"><BarChart3 size={16} aria-hidden="true" /><span>{t('Báo cáo thị trường')}</span></NavLink>
                  <NavLink className="sidebar-link" to="/market/taxonomy"><Tags size={16} aria-hidden="true" /><span>{t('Từ điển kỹ năng')}</span></NavLink>
                  <NavLink className="sidebar-link" to="/market/watchlists"><Bookmark size={16} aria-hidden="true" /><span>{t('Danh sách theo dõi')}</span></NavLink>
                </NavGroup>
                <div className="sidebar-group">
                  <p className="sidebar-group-title">{t('Tài khoản & hỗ trợ')}</p>
                  <NavLink className="sidebar-link" to="/settings/account"><CircleUserRound size={16} aria-hidden="true" /><span>{t('Tài khoản & phiên')}</span></NavLink>
                  <NavLink className="sidebar-link" to="/help"><CircleHelp size={16} aria-hidden="true" /><span>{t('Hướng dẫn')}</span></NavLink>
                </div>
                <div className="sidebar-group pt-2 border-t border-hairline">
                  <Button variant="secondary" type="button" wide onClick={() => { setDrawerOpen(false); void handleLogout(false); }} disabled={busy}>
                    <LogOut size={16} aria-hidden="true" />
                    <span>{busy ? t('Đang đăng xuất…') : t('Đăng xuất')}</span>
                  </Button>
                </div>
              </div>
            </nav>
          </div>
        </>
      )}

      <div className="app-main-column">
        <header className="app-topbar">
          <div className="app-topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              aria-label={t('Mở menu điều hướng')}
              aria-expanded={drawerOpen}
              aria-controls="mobile-nav-drawer"
              data-mobile-tour-anchor="app.account"
              onClick={openDrawer}
            >
              <Menu size={18} aria-hidden="true" />
            </button>
            <Link to="/app" aria-label={t('Trang chủ LearnLoop')} className="mobile-only-brand no-underline">
              <BrandLogo />
            </Link>
          </div>

          <div className="app-topbar-context" data-tour-anchor="app.context_switcher">
            <RenderErrorBoundary region={t('ô chọn không gian làm việc')}>
              <ContextSwitcher />
            </RenderErrorBoundary>
          </div>

          <div className="app-topbar-right">
            <NotificationBell />
            <Link
              to="/help"
              className="topbar-help-link"
              aria-label={t('Trung tâm hướng dẫn')}
              title={t('Trung tâm hướng dẫn')}
              data-tour-anchor="app.help"
            >
              <CircleHelp size={20} aria-hidden="true" />
            </Link>
            <div className="hidden items-center gap-2 md:inline-flex">
              <LanguageSwitcher />
              <ThemeSwitcher />
            </div>
            <Link to="/settings/account" className="account-name no-underline hover:text-teal-900" title={userLabel}>
              {userLabel}
            </Link>
            <Button
              variant="quiet"
              type="button"
              className="app-topbar-logout whitespace-nowrap"
              aria-label={busy ? t('Đang thoát…') : t('Đăng xuất')}
              title={t('Đăng xuất')}
              onClick={() => handleLogout(false)}
              disabled={busy}
            >
              <LogOut size={20} aria-hidden="true" />
            </Button>
          </div>
        </header>

        <main id="noi-dung" tabIndex={-1} className="app-content">
          {message && <p className="notice mb-4" role="status">{message}</p>}
          <CanonicalErrorAlert error={error} />
          <div id="ll-onboarding-hint-slot" className="mb-4 empty:hidden" />
          <RenderErrorBoundary region={t('nội dung không gian làm việc')} resetKey={location.pathname}>
            <Outlet />
          </RenderErrorBoundary>
        </main>
        <div id="ll-onboarding-inline-slot" className="ll-container pb-6 empty:hidden" />
      </div>

      <nav className="mobile-bottom-nav" aria-label={t('Điều hướng nhanh trên di động')}>
        <NavLink className="mobile-bottom-link" to="/app" end data-mobile-tour-anchor="app.home">
          <House size={18} aria-hidden="true" />
          <span>{t('Tổng quan')}</span>
        </NavLink>
        <Link className="mobile-bottom-link" to="/growth/profile" aria-current={profileArea} data-mobile-tour-anchor="growth.career_goals">
          <Sprout size={18} aria-hidden="true" />
          <span>{t('Phát triển')}</span>
        </Link>
        <NavLink className="mobile-bottom-link" to="/market/jobs" data-mobile-tour-anchor="market.aggregate_insights">
          <Search size={18} aria-hidden="true" />
          <span>{t('Thị trường')}</span>
        </NavLink>
        <NavLink className="mobile-bottom-link" to="/community">
          <UsersRound size={18} aria-hidden="true" />
          <span>{t('Cộng đồng')}</span>
        </NavLink>
        <button
          type="button"
          className="mobile-bottom-link"
          onClick={openDrawer}
          aria-label={t('Mở thêm mục điều hướng')}
          aria-haspopup="dialog"
          aria-expanded={drawerOpen}
          data-mobile-tour-anchor="mobile.more"
        >
          <Menu size={18} aria-hidden="true" />
          <span>{t('Thêm')}</span>
        </button>
      </nav>
    </div>
  );
}
