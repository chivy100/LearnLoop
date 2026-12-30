import { t } from '../i18n/locale.js';
import { recallPage, rememberPage } from './page-memory.js';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { growthApi } from '../api/growth.js';
import { marketApi } from '../api/market.js';
import { communityApi } from '../api/community.js';
import { feedbackApi } from '../api/feedback.js';
import { evidenceReviewApi } from '../api/evidence-review.js';
import { educationApi } from '../api/education.js';
import { apiClient } from '../api/client.js';
import { listOrganizationMembers } from '../api/org-members.js';
import { fetchListTotal } from '../api/list-total.js';
import { marketSourcesApi } from '../api/market-sources.js';
import { getPlatformGovernance, listPlatformOrganizations, listPlatformUsers } from '../api/platform-admin.js';
import { moderationApi } from '../api/moderation.js';
import PageHeader from '../components/ui/page-header.jsx';
import ConnectionErrorState from '../components/ui/connection-error-state.jsx';
import { formatUserGreeting, formatWorkspaceName, isBackendConnectionError } from '../components/ui/display-hygiene.js';
import { offersOrgPage } from '../auth/page-access.js';
import { getDashboardMeta, resolveDashboardArchetype, teaches, employerOnly } from './dashboard-model.js';
import LearnerDashboard from '../features/dashboard/LearnerDashboard.jsx';
import OrgAdminDashboard from '../features/dashboard/OrgAdminDashboard.jsx';
import InstructorDashboard from '../features/dashboard/InstructorDashboard.jsx';
import EmployerDashboard from '../features/dashboard/EmployerDashboard.jsx';
import PlatformDashboard from '../features/dashboard/PlatformDashboard.jsx';

export default function WorkspaceDashboardPage() {
  const { user, platformRoles = [], orgContexts = [], activeOrganizationPublicId } = useAuth();
  const noGapAnalysis = employerOnly(orgContexts);
  const activeContext = useMemo(
    () => orgContexts.find((ctx) => ctx.organizationPublicId === activeOrganizationPublicId) || null,
    [orgContexts, activeOrganizationPublicId],
  );
  const archetype = useMemo(
    () => resolveDashboardArchetype({ platformRoles, activeContext }),
    [platformRoles, activeContext],
  );
  const meta = getDashboardMeta(archetype, { canTeach: teaches(activeContext?.roles) });
  const greeting = formatUserGreeting(user?.displayName);
  const orgId = activeContext?.organizationPublicId || null;
  const showOutcomes = offersOrgPage('improvements', activeContext);
  const encodedOrgId = orgId ? encodeURIComponent(orgId) : null;

  // Coming back shows what was here before while it is refreshed; only a first visit waits.
  const person = user?.email ?? null;
  const pageKey = `${archetype}:${orgId}`;
  const [loaded, setLoaded] = useState({ key: null, data: {} });
  const remembered = loaded.key === pageKey ? loaded.data : recallPage(person, pageKey);
  const data = remembered ?? {};
  const loading = !remembered;
  const [refreshing, setRefreshing] = useState(true);
  const [connError, setConnError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [partialError, setPartialError] = useState(null);

  useEffect(() => {
    let active = true;
    setRefreshing(true);
    setConnError(false);
    setPartialError(null);

    async function load() {
      const next = {};
      const allErrors = [];
      const capture = async (key, promise) => {
        try {
          next[key] = await promise;
        } catch (err) {
          next[key] = null;
          allErrors.push(err);
        }
      };

      const org = `/orgs/${encodeURIComponent(orgId ?? '')}`;
      // Totals are optional: without them a tile falls back to the loaded page, marked "+".
      const total = (key, path, params) => capture(key, fetchListTotal(apiClient, path, params));
      const casesTotal = () => total('casesTotal', `${org}/support-cases`, { sortBy: 'createdAt' });
      const modTotal = () => total('modTotal', '/admin/moderation-queue', { sortBy: 'createdAt' });

      if (archetype === 'learner') {
        await Promise.all([
          capture('skillsPage', growthApi.listSkills({ params: { archived: 'no' } })),
          capture('goals', growthApi.listGoals()),
          capture('roadmapsPage', growthApi.listRoadmaps()),
          ...(noGapAnalysis ? [] : [capture('gap', growthApi.getGapAnalysis())]),
          capture('reports', marketApi.reports()),
          capture('groups', communityApi.listPublicGroups()),
          capture('senderCases', feedbackApi.listSenderCases()),
        ]);
        // A list that arrived whole is already counted. The Backend is asked only for a longer one,
        // because every request counts against the learner's Personal Growth rate limit.
        const counts = [];
        const count = (list, key, path, params, fromList) => {
          if (!list) return;
          if (list.pagination?.hasNext) counts.push(total(key, path, params));
          else next[key] = fromList(list.items ?? list);
        };
        const goals = next.goals && { items: next.goals, pagination: next.goals.pagination };
        count(next.skillsPage, 'skillsTotal', '/growth/skills', { sortBy: 'name', archived: 'no' }, (items) => items.length);
        count(next.skillsPage, 'skillsVerified', '/growth/skills', { verificationStatus: 'verified', archived: 'no' }, (items) => items.filter((item) => item.verificationStatus === 'verified').length);
        count(next.skillsPage, 'skillsAssessed', '/growth/skills', { verificationStatus: 'assessed', archived: 'no' }, (items) => items.filter((item) => item.verificationStatus === 'assessed').length);
        count(goals, 'goalsTotal', '/growth/career-goals', { sortBy: 'updatedAt' }, (items) => items.length);
        count(goals, 'goalsActive', '/growth/career-goals', { status: 'active' }, (items) => items.filter((item) => item.status === 'active').length);
        count(next.roadmapsPage, 'roadmapsTotal', '/growth/roadmaps', { sortBy: 'updatedAt' }, (items) => items.length);
        await Promise.all(counts);
        const firstRoadmapId = next.roadmapsPage?.items?.[0]?.id;
        if (firstRoadmapId) {
          await capture('roadmapItems', growthApi.listRoadmapItems(firstRoadmapId));
        }
      } else if (archetype === 'org_admin' && orgId) {
        await Promise.all([
          capture('membersPage', listOrganizationMembers(apiClient, orgId, { limit: 100, offset: 0, roleCounts: true })),
          capture('proposals', educationApi.listProposals(orgId)),
          capture('casesPage', feedbackApi.listHandlerCases(orgId, { limit: 25 })),
          casesTotal(),
        ]);
      } else if (archetype === 'instructor_mentor' && orgId) {
        await Promise.all([
          // Reviews and proposals are for instructors: a mentor is never assigned to a class.
          ...(teaches(activeContext?.roles) ? [
            capture('evidenceReviews', evidenceReviewApi.listEvidenceReviews(orgId)),
            total('reviewsTotal', `${org}/evidence-reviews`, { sortBy: 'createdAt' }),
          ] : []),
          casesTotal(),
          capture('casesPage', feedbackApi.listHandlerCases(orgId, { limit: 25 })),
          // A mentor may not read proposals or class reports, so nothing is asked for them.
          ...(teaches(activeContext?.roles) ? [capture('proposals', educationApi.listProposals(orgId))] : []),
        ]);
      } else if (archetype === 'employer' && orgId) {
        await Promise.all([
          ...(showOutcomes ? [capture('yswd', educationApi.listYswd(orgId))] : []),
          capture('reports', marketApi.reports()),
          total('reportsTotal', '/market/reports', { sortBy: 'generatedAt' }),
        ]);
      } else if (archetype === 'platform_admin') {
        await Promise.all([
          capture('governance', getPlatformGovernance()),
          total('sourcesTotal', '/admin/market/data-sources', { sortBy: 'createdAt' }),
          capture('orgsPage', listPlatformOrganizations({ limit: 1, offset: 0 })),
          capture('usersPage', listPlatformUsers({ limit: 1, offset: 0 })),
          capture('sourcesPage', marketSourcesApi.list({ limit: 20 })),
        ]);
      } else if (archetype === 'platform_moderator') {
        await Promise.all([
          modTotal(),
          total('groupsTotal', '/community/groups', { sortBy: 'createdAt' }),
          capture('modQueue', moderationApi.listModerationQueue({ platform: true, limit: 20, offset: 0 })),
          capture('groups', communityApi.listPublicGroups()),
        ]);
      }

      if (!active) return;
      const allFailedDueToNetwork = Object.keys(next).length > 0
        && Object.values(next).every((v) => v === null)
        && allErrors.some(isBackendConnectionError);
      setConnError(allFailedDueToNetwork);
      // A server failure must not read as "you have no data yet".
      setPartialError(allErrors.find((err) => isBackendConnectionError(err) || err?.response?.status >= 500) ?? null);
      setLoaded({ key: pageKey, data: next });
      // A half-loaded page is not worth showing again.
      if (!allErrors.length) rememberPage(person, pageKey, next);
      setRefreshing(false);
    }

    void load();
    return () => { active = false; };
  }, [archetype, orgId, reloadTick, noGapAnalysis, person, pageKey]);

  const headerTitle = activeContext
    ? t('{greeting} tại {organization}', { greeting, organization: formatWorkspaceName(activeContext.name) })
    : greeting;

  if (connError) {
    return (
      <div className="ll-enter">
        <PageHeader eyebrow={meta.eyebrow} title={headerTitle} description={meta.subtitle} helpTo="/help" />
        <ConnectionErrorState onRetry={() => setReloadTick((n) => n + 1)} busy={refreshing} />
      </div>
    );
  }

  // ---------- LEARNER DASHBOARD ----------
  if (archetype === 'learner') {
    return (
      <LearnerDashboard
        canAnalyseGap={!noGapAnalysis}
        data={data}
        headerTitle={headerTitle}
        loading={loading}
        meta={meta}
        partialError={partialError}
        setReloadTick={setReloadTick}
      />
    );
  }

  // ---------- ORG ADMIN DASHBOARD ----------
  if (archetype === 'org_admin') {
    return (
      <OrgAdminDashboard
        data={data}
        encodedOrgId={encodedOrgId}
        headerTitle={headerTitle}
        loading={loading}
        meta={meta}
        partialError={partialError}
        setReloadTick={setReloadTick}
      />
    );
  }

  // ---------- INSTRUCTOR / MENTOR DASHBOARD ----------
  if (archetype === 'instructor_mentor') {
    return (
      <InstructorDashboard
        activeContext={activeContext}
        canTeach={teaches(activeContext?.roles)}
        data={data}
        encodedOrgId={encodedOrgId}
        headerTitle={headerTitle}
        loading={loading}
        meta={meta}
        partialError={partialError}
        setReloadTick={setReloadTick}
      />
    );
  }

  // ---------- EMPLOYER DASHBOARD ----------
  if (archetype === 'employer') {
    return (
      <EmployerDashboard
        data={data}
        encodedOrgId={encodedOrgId}
        headerTitle={headerTitle}
        loading={loading}
        meta={meta}
        partialError={partialError}
        setReloadTick={setReloadTick}
        showAnalytics={offersOrgPage('analytics', activeContext)}
        showOutcomes={showOutcomes}
      />
    );
  }

  // ---------- PLATFORM ADMIN / MODERATOR DASHBOARD ----------
  return (
    <PlatformDashboard
      archetype={archetype}
      data={data}
      headerTitle={headerTitle}
      loading={loading}
      meta={meta}
      partialError={partialError}
      setReloadTick={setReloadTick}
    />
  );
}
