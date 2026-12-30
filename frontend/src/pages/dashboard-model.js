import { t } from '../i18n/locale.js';

/**
 * Pure helper functions for role-aware WorkspaceDashboardPage.
 * Never fabricates KPI numbers or derives global totals from partial pages.
 */

export function resolveDashboardArchetype({ platformRoles = [], activeContext = null } = {}) {
  const normPlatform = (platformRoles || []).map((role) => String(role).toLowerCase());
  const isApprovedOrg = activeContext && String(activeContext.organizationStatus || '').toLowerCase() === 'approved';
  const orgRoles = isApprovedOrg
    ? (activeContext.roles || []).map((role) => String(role).toLowerCase())
    : [];

  if (isApprovedOrg) {
    if (orgRoles.includes('org_admin')) return 'org_admin';
    if (orgRoles.includes('instructor') || orgRoles.includes('mentor')) return 'instructor_mentor';
    if (orgRoles.includes('employer')) return 'employer';
    return 'learner';
  }

  if (normPlatform.includes('platform_admin')) return 'platform_admin';
  if (normPlatform.includes('platform_moderator')) return 'platform_moderator';
  return 'learner';
}

export function getDashboardMeta(archetype, { canTeach = true } = {}) {
  switch (archetype) {
    case 'org_admin':
      return {
        eyebrow: t('Quản trị tổ chức'),
        subtitle: t('Theo dõi quy mô thành viên, trạng thái đề xuất cải tiến và các tác vụ cần xử lý trong tổ chức.'),
      };
    case 'instructor_mentor':
      return {
        eyebrow: t('Không gian giảng dạy & cố vấn'),
        subtitle: canTeach
          ? t('Ưu tiên các minh chứng chờ duyệt, hàng đợi hỗ trợ người học và phân tích lớp học.')
          : t('Ưu tiên hàng đợi hỗ trợ và nhật ký người học chia sẻ với bạn.'),
      };
    case 'employer':
      return {
        eyebrow: t('Không gian đối tác tuyển dụng'),
        subtitle: t('Nắm bắt tổng quan học tập bảo vệ quyền riêng tư và theo dõi các cải tiến đào tạo.'),
      };
    case 'platform_admin':
      return {
        eyebrow: t('Điều hành nền tảng'),
        subtitle: t('Giám sát tổ chức, người dùng, quyền nền tảng và nguồn dữ liệu thị trường.'),
      };
    case 'platform_moderator':
      return {
        eyebrow: t('Điều phối cộng đồng'),
        subtitle: t('Rà soát báo cáo vi phạm được chuyển cấp và giữ môi trường học tập an toàn.'),
      };
    default:
      return {
        eyebrow: t('Không gian phát triển cá nhân'),
        subtitle: t('Theo dõi năng lực, lộ trình học tập, tín hiệu thị trường và hoạt động cộng đồng của bạn.'),
      };
  }
}

export function summarizeSkillVerification(skills = []) {
  const counts = { verified: 0, assessed: 0, self_reported: 0 };
  for (const skill of skills) {
    const status = String(skill?.verificationStatus || 'self_reported').toLowerCase();
    if (status === 'verified') counts.verified += 1;
    else if (status === 'assessed') counts.assessed += 1;
    else counts.self_reported += 1;
  }
  return counts;
}

export function countMemberRoles(members = [], totals = null) {
  const counts = new Map([
    ['learner', 0],
    ['instructor', 0],
    ['mentor', 0],
    ['employer', 0],
    ['org_admin', 0],
  ]);
  for (const member of members) {
    const roles = Array.isArray(member?.roles) ? member.roles : [];
    for (const r of roles) {
      const key = String(r).toLowerCase();
      if (counts.has(key)) counts.set(key, counts.get(key) + 1);
    }
  }
  // Server totals cover every member; the loaded page is only the fallback.
  if (totals) for (const key of counts.keys()) counts.set(key, Number(totals[key] ?? 0));
  return [
    { key: 'learner', label: t('Người học'), value: counts.get('learner'), tone: 'default' },
    { key: 'instructor', label: t('Giảng viên'), value: counts.get('instructor'), tone: 'success' },
    { key: 'mentor', label: t('Cố vấn (Mentor)'), value: counts.get('mentor'), tone: 'success' },
    { key: 'employer', label: t('Đối tác tuyển dụng'), value: counts.get('employer'), tone: 'muted' },
    { key: 'org_admin', label: t('Quản trị tổ chức'), value: counts.get('org_admin'), tone: 'warning' },
  ].filter((item) => item.value > 0);
}

/** Proposals and class reports belong to the instructor role; a mentor-only membership has neither. */
export const teaches = (roles) => (roles ?? []).some((role) => String(role).toLowerCase() === 'instructor');

/** Mirrors the Backend: somebody whose only organization role is employer has no gap analysis. */
export const employerOnly = (orgContexts) => {
  const roles = (orgContexts ?? []).flatMap((context) => context.roles ?? []).map((role) => String(role).toLowerCase());
  return roles.includes('employer') && !roles.some((role) => ['learner', 'instructor', 'mentor', 'org_admin'].includes(role));
};

/** The organizations that are open right now and where this person is an employer. */
export const employerContexts = (orgContexts) => (orgContexts ?? []).filter((context) => String(context.organizationStatus || '').toLowerCase() === 'approved'
  && (context.roles ?? []).some((role) => String(role).toLowerCase() === 'employer'));

/**
 * The one thing a learner should do next. 'unknown' when a list did not arrive: the home page then
 * only greets, rather than telling someone to start over.
 */
export function learnerNextStep({ activeGoals, roadmaps, items, hasMoreItems = false }) {
  if (!roadmaps) return { step: 'unknown' };
  if (roadmaps.length === 0) {
    if (activeGoals == null) return { step: 'unknown' };
    return { step: activeGoals > 0 ? 'roadmap' : 'goal' };
  }
  if (!items) return { step: 'unknown' };
  if (items.length === 0) return { step: 'milestone' };
  const item = ['in_progress', 'not_started', 'blocked']
    .map((status) => items.find((entry) => entry.status === status))
    .find(Boolean);
  if (item) return { step: 'learning', item };
  return { step: hasMoreItems ? 'unknown' : 'done' };
}
