import { Suspense, lazy } from 'react';
import ScrollKeeper from './components/ScrollKeeper.jsx';
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { isMockApi } from './api/client.js';
import { useAuth } from './auth/AuthProvider.jsx';
import GuestOnlyRoute from './auth/GuestOnlyRoute.jsx';
import RequireAuth, { LoadingState, SessionRecoveryState } from './auth/RequireAuth.jsx';
import { PageGate } from './components/AccessDenied.jsx';
import AppShell from './components/AppShell.jsx';
import AuthBrandPanel from './components/AuthBrandPanel.jsx';
import PublicShell from './components/PublicShell.jsx';
import OnboardingExperience from './components/onboarding/OnboardingExperience.jsx';
import RenderErrorBoundary from './components/RenderErrorBoundary.js';
import { Card } from './components/ui/card.jsx';
import { buttonStyles } from './components/ui/button.jsx';
import { t } from './i18n/locale.js';

const WorkspaceDashboardPage = lazy(() => import('./pages/WorkspaceDashboardPage.jsx'));
const EducationStructurePage = lazy(() => import('./pages/EducationStructurePage.jsx'));
const LoginPage = lazy(() => import('./pages/LoginPage.jsx'));
const RegisterPage = lazy(() => import('./pages/RegisterPage.jsx'));
const VerifyEmailPage = lazy(() => import('./pages/VerifyEmailPage.jsx'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage.jsx'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage.jsx'));
const AccountSettingsPage = lazy(() => import('./pages/AccountSettingsPage.jsx'));
const AccountSuspendedPage = lazy(() => import('./pages/AccountSuspendedPage.jsx'));
const OrgMemberAssignmentPage = lazy(() => import('./pages/OrgMemberAssignmentPage.jsx'));
const PlatformOrganizationsPage = lazy(() => import('./pages/PlatformOrganizationsPage.jsx'));
const PlatformUsersPage = lazy(() => import('./pages/PlatformUsersPage.jsx'));
const AuditLogViewerPage = lazy(() => import('./pages/AuditLogViewerPage.jsx'));
const CommunityPage = lazy(() => import('./pages/CommunityPage.jsx'));
const ModerationQueuePage = lazy(() => import('./pages/ModerationQueuePage.jsx'));
const LearningPulsePage = lazy(() => import('./pages/LearningPulsePage.jsx'));
const FeedbackSubmitPage = lazy(() => import('./pages/FeedbackSubmitPage.jsx'));
const CaseHandlerQueuePage = lazy(() => import('./pages/CaseHandlerQueuePage.jsx'));
const FeedbackCasesPage = lazy(() => import('./pages/FeedbackCasesPage.jsx'));
const ExceptionalAccessPage = lazy(() => import('./pages/ExceptionalAccessPage.jsx'));
const EducationDashboardPage = lazy(() => import('./pages/EducationDashboardPage.jsx'));
const ImprovementProposalsPage = lazy(() => import('./pages/ImprovementProposalsPage.jsx'));
const OutcomesPage = lazy(() => import('./pages/OutcomesPage.jsx'));
const MarketSourcesAdminPage = lazy(() => import('./pages/MarketSourcesAdminPage.jsx'));
const MarketImportsAdminPage = lazy(() => import('./pages/MarketImportsAdminPage.jsx'));
const MarketJobsPage = lazy(() => import('./pages/MarketJobsPage.jsx'));
const MarketReportsPage = lazy(() => import('./pages/MarketReportsPage.jsx'));
const PublicTaxonomyPage = lazy(() => import('./pages/PublicTaxonomyPage.jsx'));
const TaxonomyPage = lazy(() => import('./pages/TaxonomyPage.jsx'));
const WatchlistsPage = lazy(() => import('./pages/WatchlistsPage.jsx'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage.jsx'));
const HelpReplayPage = lazy(() => import('./pages/HelpReplayPage.jsx'));
const PersonalGrowthPage = lazy(() => import('./pages/PersonalGrowthPage.jsx'));
const EvidenceReviewPage = lazy(() => import('./pages/EvidenceReviewPage.jsx'));
const PublicProfilePage = lazy(() => import('./pages/PublicProfilePage.jsx'));
const SharedJournalPage = lazy(() => import('./pages/SharedJournalPage.jsx'));
const SharedJournalsInboxPage = lazy(() => import('./pages/SharedJournalsInboxPage.jsx'));

function RootRedirect() {
  const { status } = useAuth();
  if (status === 'initializing') return <LoadingState label={t('Đang tải không gian học tập…')} />;
  if (status === 'suspended') return <Navigate to="/account-suspended" replace />;
  if (status === 'recovery') return <SessionRecoveryState />;
  return <Navigate to={status === 'authenticated' ? '/app' : '/login'} replace />;
}

function AuthLayout() {
  return (
    <div className="auth-shell">
      <AuthBrandPanel />
      <main className="auth-form-stage">
        <div className="auth-form-inner ll-enter ll-enter-1">
          <RenderErrorBoundary region={t('màn hình xác thực')}>
            <Outlet />
          </RenderErrorBoundary>
        </div>
      </main>
    </div>
  );
}

/** Market and community pages are public; a signed-in user keeps the workspace navigation around them. */
function BrowseShell() {
  const { status } = useAuth();
  if (status === 'initializing') return <LoadingState />;
  return status === 'authenticated' ? <AppShell /> : <PublicShell />;
}

function NotFound() {
  return (
    <main className="center-state">
      <Card className="state-card text-left">
        <p className="eyebrow">404</p>
        <h1>{t('Không tìm thấy trang')}</h1>
        <p className="muted-copy mb-5">{t('Địa chỉ này không thuộc không gian làm việc LearnLoop hiện tại.')}</p>
        <Link className={buttonStyles({ variant: 'primary' })} to="/">
          {t('Về trang chủ')}
        </Link>
      </Card>
    </main>
  );
}

function RouteTree() {
  const location = useLocation();
  return (
    <>
      <Suspense fallback={<LoadingState label={t('Đang tải giao diện…')} />}>
        <Routes location={location}>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/account-suspended" element={<AccountSuspendedPage />} />
        <Route element={<BrowseShell />}>
          <Route path="/community" element={<CommunityPage />} />
          <Route path="/community/charter" element={<CommunityPage />} />
          <Route path="/community/groups" element={<CommunityPage />} />
          <Route path="/community/groups/:groupId" element={<CommunityPage />} />
          <Route path="/market" element={<Navigate to="/market/jobs" replace />} />
          <Route path="/market/jobs" element={<MarketJobsPage />} />
          <Route path="/market/jobs/:jobId" element={<MarketJobsPage />} />
          <Route path="/market/reports" element={<MarketReportsPage />} />
        </Route>
        <Route element={<GuestOnlyRoute />}>
          <Route element={<AuthLayout />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
          </Route>
        </Route>
        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
           {/* The skill list helps someone plan their own learning, so it sits behind sign-in. */}
           <Route path="/market/taxonomy" element={<PublicTaxonomyPage />} />
           <Route element={<PageGate />}>
            <Route path="/app" element={<WorkspaceDashboardPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/settings/account" element={<AccountSettingsPage />} />
            <Route path="/profiles/:publicUserRef" element={<PublicProfilePage />} />
            <Route path="/orgs/:orgId/shared-journals" element={<SharedJournalsInboxPage />} />
            <Route path="/orgs/:orgId/shared-journals/:journalId" element={<SharedJournalPage />} />
            <Route path="/orgs/:orgId/admin/members" element={<OrgMemberAssignmentPage />} />
            <Route path="/orgs/:orgId/admin/audit-logs" element={<AuditLogViewerPage scope="organization" />} />
            <Route path="/platform-admin/orgs" element={<PlatformOrganizationsPage />} />
            <Route path="/platform-admin/users" element={<PlatformUsersPage />} />
            <Route path="/platform-admin/audit-logs" element={<AuditLogViewerPage scope="platform" />} />
            <Route path="/community/groups/:groupId/moderation" element={<ModerationQueuePage />} />
            <Route path="/platform-admin/moderation" element={<ModerationQueuePage />} />
            <Route path="/growth/pulses" element={<LearningPulsePage />} />
            <Route path="/growth/*" element={<PersonalGrowthPage />} />
            <Route path="/orgs/:orgId/reviews/evidence" element={<EvidenceReviewPage />} />
            <Route path="/orgs/:orgId/support/pulses" element={<LearningPulsePage />} />
            <Route path="/orgs/:orgId/support/feedback" element={<FeedbackSubmitPage />} />
            <Route path="/orgs/:orgId/support/feedback/new" element={<FeedbackSubmitPage />} />
            <Route path="/orgs/:orgId/support/cases" element={<CaseHandlerQueuePage />} />
            <Route path="/orgs/:orgId/support/cases/:caseRef" element={<CaseHandlerQueuePage />} />
            <Route path="/me/feedback-cases" element={<FeedbackCasesPage />} />
            <Route path="/platform-admin/support-audit" element={<ExceptionalAccessPage />} />
            <Route path="/orgs/:orgId/admin/education-structure" element={<EducationStructurePage />} />
            <Route path="/orgs/:orgId/education/analytics" element={<EducationDashboardPage />} />
            <Route path="/orgs/:orgId/education/reports" element={<EducationDashboardPage />} />
            <Route path="/orgs/:orgId/education/proposals" element={<ImprovementProposalsPage />} />
            <Route path="/orgs/:orgId/education/you-said-we-did" element={<OutcomesPage />} />
            <Route path="/market/watchlists" element={<WatchlistsPage />} />
            <Route path="/platform-admin/market/sources" element={<MarketSourcesAdminPage />} />
            <Route path="/platform-admin/market/imports" element={<MarketImportsAdminPage />} />
            <Route path="/platform-admin/market/taxonomy" element={<TaxonomyPage />} />
            <Route path="/help" element={<HelpReplayPage />} />
           </Route>
          </Route>
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      <OnboardingExperience />
      <ScrollKeeper />
    </>
  );
}

export default function App() {
  return (
    <div className={isMockApi ? 'has-mock-banner' : undefined}>
      {isMockApi && (
        <div className="mock-banner" role="status">
          {t('Chế độ dữ liệu mẫu. Nội dung hiển thị chỉ dùng để minh họa giao diện.')}
        </div>
      )}
      <RouteTree />
    </div>
  );
}
