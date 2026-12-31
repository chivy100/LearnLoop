const MOCK_USER = Object.freeze({
  publicId: 'mock-user-01',
  email: 'learner@example.test',
  displayName: 'Sample Learner',
  status: 'active',
});

const MOCK_CONTEXTS = Object.freeze([
  {
    organizationPublicId: 'mock-org-01',
    slug: 'sample-learning-group',
    name: 'Sample Learning Group',
    organizationStatus: 'approved',
    permissionVersion: '1',
    roles: ['LEARNER'],
  },
  {
    organizationPublicId: 'mock-org-02',
    slug: 'sample-college',
    name: 'Sample College',
    organizationStatus: 'approved',
    permissionVersion: '1',
    roles: ['LEARNER'],
  },
]);
const MOCK_ORG_ADMIN_CONTEXTS = Object.freeze([{
  organizationPublicId: '11111111-1111-4111-8111-111111111111',
  slug: 'sample-org-admin-context',
  name: 'Sample Organization Admin Context',
  organizationStatus: 'approved',
  permissionVersion: '1',
  roles: ['org_admin'],
}]);
const MOCK_INSTRUCTOR_CONTEXTS = Object.freeze([{
  organizationPublicId: '11111111-1111-4111-8111-111111111111',
  slug: 'sample-org-admin-context',
  name: 'Sample Organization Admin Context',
  organizationStatus: 'approved',
  permissionVersion: '1',
  roles: ['instructor'],
}]);
const MOCK_MENTOR_CONTEXTS = Object.freeze([{
  organizationPublicId: '11111111-1111-4111-8111-111111111111',
  slug: 'sample-org-admin-context',
  name: 'Sample Organization Admin Context',
  organizationStatus: 'approved',
  permissionVersion: '1',
  roles: ['mentor'],
}]);
const MOCK_EMPLOYER_CONTEXTS = Object.freeze([{
  organizationPublicId: '11111111-1111-4111-8111-111111111111',
  slug: 'sample-org-admin-context',
  name: 'Sample Organization Admin Context',
  organizationStatus: 'approved',
  permissionVersion: '1',
  roles: ['employer'],
}]);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ORG_TRANSITIONS = new Set(['draft:approved', 'approved:suspended', 'suspended:approved']);
const USER_TRANSITIONS = new Set(['active:suspended', 'suspended:active']);

function response(config, status, data, extra = undefined) {
  const normalizedExtra = extra && typeof extra === 'object'
    ? (Object.hasOwn(extra, 'pagination') || Object.hasOwn(extra, 'meta') ? extra : { pagination: extra })
    : {};
  const { meta: extraMeta, ...restExtra } = normalizedExtra;
  return {
    config,
    data: {
      data,
      ...restExtra,
      meta: {
        ...(extraMeta && typeof extraMeta === 'object' ? extraMeta : {}),
        requestId: 'mock-request',
        timestampUtc: new Date().toISOString(),
      },
    },
    headers: {},
    status,
    statusText: 'Mock',
    request: {},
  };
}

function fail(axios, config, status, code, message, details) {
  const result = {
    config,
    data: { error: { code, message, requestId: 'mock-request', ...(details ? { details } : {}) } },
    headers: {},
    status,
    statusText: 'Mock Error',
    request: {},
  };
  return Promise.reject(new axios.AxiosError(message, axios.AxiosError.ERR_BAD_RESPONSE, config, null, result));
}

function getHeader(headers, name) {
  if (!headers) return undefined;
  if (typeof headers.get === 'function') return headers.get(name);
  const target = name.toLowerCase();
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === target);
  return entry?.[1];
}

function verifyMockPassword(password) {
  return typeof password === 'string' && password.length > 0 && password !== 'wrong-password';
}

function makeSeedUsers() {
  return [
    {
      userPublicId: 'mock-user-01',
      displayName: 'Sample Learner',
      email: 'learner@example.test',
      emailVerified: true,
      status: 'active',
      platformRoles: [],
      orgAdminOf: [],
      createdAt: '2026-12-01T08:00:00.000Z',
    },
    {
      userPublicId: '22222222-2222-4222-8222-222222222222',
      displayName: 'Sample Organization Admin',
      email: 'org-admin@example.test',
      emailVerified: true,
      status: 'active',
      platformRoles: [],
      orgAdminOf: ['11111111-1111-4111-8111-111111111111'],
      createdAt: '2026-12-02T08:00:00.000Z',
    },
    {
      userPublicId: '33333333-3333-4333-8333-333333333333',
      displayName: 'Sample Platform Admin',
      email: 'platform-admin@example.test',
      emailVerified: true,
      status: 'active',
      platformRoles: ['platform_admin'],
      orgAdminOf: [],
      createdAt: '2026-12-03T08:00:00.000Z',
    },
    {
      userPublicId: '44444444-4444-4444-8444-444444444444',
      displayName: 'Eligible Admin User',
      email: 'eligible-admin@example.test',
      emailVerified: true,
      status: 'active',
      platformRoles: [],
      orgAdminOf: [],
      createdAt: '2026-12-04T08:00:00.000Z',
    },
    {
      userPublicId: '55555555-5555-4555-8555-555555555555',
      displayName: 'Sample Instructor',
      email: 'instructor@example.test',
      emailVerified: true,
      status: 'active',
      platformRoles: [],
      orgAdminOf: [],
      createdAt: '2026-12-05T08:00:00.000Z',
    },
    {
      userPublicId: '66666666-6666-4666-8666-666666666666',
      displayName: 'Sample Mentor',
      email: 'mentor@example.test',
      emailVerified: true,
      status: 'active',
      platformRoles: [],
      orgAdminOf: [],
      createdAt: '2026-12-06T08:00:00.000Z',
    },
    {
      userPublicId: '77777777-7777-4777-8777-777777777777',
      displayName: 'Sample Employer',
      email: 'employer@example.test',
      emailVerified: true,
      status: 'active',
      platformRoles: [],
      orgAdminOf: [],
      createdAt: '2026-12-07T08:00:00.000Z',
    },
    {
      userPublicId: '88888888-8888-4888-8888-888888888888',
      displayName: 'Sample Platform Moderator',
      email: 'platform-mod@example.test',
      emailVerified: true,
      status: 'active',
      platformRoles: ['platform_moderator'],
      orgAdminOf: [],
      createdAt: '2026-12-08T08:00:00.000Z',
    },
    {
      userPublicId: '99999999-9999-4999-8999-999999999998',
      displayName: 'Sample Group Moderator',
      email: 'group-mod@example.test',
      emailVerified: true,
      status: 'active',
      platformRoles: [],
      orgAdminOf: [],
      createdAt: '2026-12-09T08:00:00.000Z',
    },
  ];
}

function makeSeedOrgs() {
  return [
    {
      organizationPublicId: '11111111-1111-4111-8111-111111111111',
      name: 'Sample Organization Admin Context',
      status: 'approved',
      createdAt: '2026-12-01T09:00:00.000Z',
    },
  ];
}

export function createMockAdapter(axios, { latencyMs = 80, scenarioForRequest = null } = {}) {
  const mockNotifications = [
    { id: '2', event: 'GROUP_COMMENT_RECEIVED', params: { groupId: 'mock-group-1', groupName: 'Sample Study Group', target: 'post' }, organization: null, createdAt: '2026-12-21T09:30:00.000Z', read: false },
    { id: '1', event: 'EVIDENCE_REVIEWED', params: { outcome: 'approved' }, organization: { publicId: MOCK_ORG_ADMIN_CONTEXTS[0].organizationPublicId, name: MOCK_ORG_ADMIN_CONTEXTS[0].name }, createdAt: '2026-12-20T09:00:00.000Z', read: true },
  ];
  let authenticated = false;
  let activeEmail = null;
  let accessTokenVersion = 0;
  let orgAdmin = false;
  let platformAdmin = false;
  let orgCounter = 1;
  const users = makeSeedUsers();
  const orgs = makeSeedOrgs();
  const MOCK_GROUP_ID = '99999999-9999-4999-8999-999999999999';
  const communityGroups = [
    {
      publicId: MOCK_GROUP_ID,
      name: 'Nhóm học tập JavaScript',
      topic: 'JavaScript',
      description: 'Nhóm trao đổi thực hành JavaScript và kiểm thử.',
      visibility: 'public',
      status: 'active',
      memberCount: 3,
      createdAt: '2026-12-01T08:00:00.000Z',
      viewerRoleCode: null,
    },
  ];
  const communityMembers = new Map();
  const joinedCommunityGroupIds = new Set();
  const communityPosts = new Map();
  const communityComments = new Map();
  const communityReactions = new Map();
  const contentReports = [];
  const VALID_MOCK_REACTIONS = new Set(['like', 'helpful', 'insightful', 'thanks']);
  function findCommunityItem(groupId, targetType, targetId) {
    const list = targetType === 'post' ? communityPosts.get(groupId) : communityComments.get(groupId);
    return list?.find((item) => Number(item.id) === Number(targetId)) ?? null;
  }
  function viewerReactionOf(targetType, targetId) {
    if (!authenticated || !activeEmail) return null;
    return communityReactions.get(`${targetType}:${targetId}`)?.get(activeEmail) ?? null;
  }
  let nextCommunityId = 1;
  const pulseRowsByScope = new Map();
  const feedbackCases = [];

  function activeUserRecord() {
    if (!activeEmail) return null;
    return users.find((user) => user.email === activeEmail) ?? null;
  }

  function contextsForActiveUser() {
    if (orgAdmin) return MOCK_ORG_ADMIN_CONTEXTS;
    if (activeEmail === 'instructor@example.test') return MOCK_INSTRUCTOR_CONTEXTS;
    if (activeEmail === 'mentor@example.test') return MOCK_MENTOR_CONTEXTS;
    if (activeEmail === 'employer@example.test') return MOCK_EMPLOYER_CONTEXTS;
    return MOCK_CONTEXTS;
  }

  function publicUserOf(record, emailFallback) {
    if (!record) return { ...MOCK_USER, email: emailFallback };
    return {
      publicId: record.userPublicId,
      email: record.email,
      displayName: record.displayName,
      status: record.status,
    };
  }

  function activeVerifiedOrgAdminCount(orgPublicId) {
    return users.filter(
      (user) => user.status === 'active' && user.emailVerified && user.orgAdminOf.includes(orgPublicId),
    ).length;
  }

  function isLastActivePlatformAdmin(target) {
    if (!target.platformRoles.includes('platform_admin') || target.status !== 'active') return false;
    return users.filter((u) => u.status === 'active' && u.platformRoles.includes('platform_admin')).length <= 1;
  }

  function isLastActiveOrgAdmin(target) {
    return target.orgAdminOf.some((orgId) => !users.some(
      (u) => u.userPublicId !== target.userPublicId && u.status === 'active' && u.emailVerified && u.orgAdminOf.includes(orgId),
    ));
  }

  /** No sample account owns a group alone. */
  function closurePreviewOf(target) {
    const alone = (orgId) => !users.some((u) => u.userPublicId !== target.userPublicId && u.status === 'active' && u.emailVerified && u.orgAdminOf.includes(orgId));
    return {
      holdsPlatformAdmin: target.platformRoles.includes('platform_admin'),
      groups: [],
      organizations: orgs.filter((org) => target.orgAdminOf.includes(org.organizationPublicId)).map((org) => ({ organizationId: org.organizationPublicId, name: org.name, status: org.status, roles: ['org_admin'], onlyAdmin: alone(org.organizationPublicId) })),
      contentKept: { posts: 0, comments: 0 },
      waitingRequest: null,
    };
  }

  function toOrgDto(org) {
    return {
      organizationPublicId: org.organizationPublicId,
      name: org.name,
      status: org.status,
      createdAt: org.createdAt,
      activeOrgAdminCount: activeVerifiedOrgAdminCount(org.organizationPublicId),
    };
  }

  function toUserDto(user) {
    return {
      userPublicId: user.userPublicId,
      displayName: user.displayName,
      email: user.email,
      emailVerified: user.emailVerified,
      status: user.status,
      platformRoles: [...user.platformRoles],
      createdAt: user.createdAt,
    };
  }

  const mockSnapshots = [
    {
      id: '1',
      organizationId: 'mock-org-01',
      cohortId: '50',
      cohortName: 'Lập trình Web K1',
      reportCatalogueCode: 'COHORT_PULSE_CONFIDENCE',
      periodBucketKey: '2026-11',
      suppressionState: 'visible',
      distinctContributorsCount: 14,
      metricsPayload: { meanConfidence: 3.9, responseCount: 14 },
      status: 'AVAILABLE',
    },
  ];
  const mockProposals = [
    {
      id: '1',
      organizationId: 'mock-org-01',
      cohortId: '50',
      cohortName: 'Lập trình Web K1',
      aggregateSnapshotId: '1',
      ownerUserId: '2',
      title: 'Add guided SQL join lab hints',
      problemSummary: 'Aggregate pulse flagged elevated difficulty in week 4.',
      evidenceSummary: 'Visible snapshot #1 (2026-11, >= 10 contributors).',
      status: 'approved',
      decisionReason: null,
      implementationNote: null,
      outcomeSummary: null,
      createdAt: '2026-11-20T09:00:00.000Z',
      updatedAt: '2026-11-22T10:00:00.000Z',
    },
  ];
  const mockYswdItems = [
    {
      id: '1',
      organizationId: 'mock-org-01',
      cohortId: '50',
      cohortName: 'Lập trình Web K1',
      improvementProposalId: '1',
      summaryHeadline: 'More worked examples for SQL joins',
      status: 'under_review',
      actionOrReason: null,
      publishedAt: '2026-11-21T08:00:00.000Z',
      updatedAt: '2026-11-21T08:00:00.000Z',
    },
  ];

  function mockEducationReport(orgId, searchParams) {
    const reportCode = searchParams.get('reportCode') || 'COHORT_PULSE_CONFIDENCE';
    const periodBucket = searchParams.get('periodBucket') || '2026-11';
    if (reportCode === 'COHORT_FEEDBACK_TOPICS') {
      return {
        reportCode,
        periodBucket,
        bucketType: 'month',
        correctionVersion: Number(searchParams.get('correctionVersion') || 1),
        finalized: true,
        cells: [
          {
            id: 'pool-a::sql_joins',
            label: 'SQL Joins',
            value: 62.5,
            metrics: { topicCode: 'sql_joins', topicLabel: 'SQL Joins', sharePct: 62.5 },
            distinctContributorsCount: 14,
            suppressed: false,
            suppression: null,
            suppressionState: 'visible',
            status: 'AVAILABLE',
          },
          {
            id: 'pool-a::exam_timing',
            label: 'Exam Timing',
            value: null,
            metrics: null,
            distinctContributorsCount: null,
            suppressed: true,
            suppression: 'primary',
            suppressionState: 'primary_suppressed',
            status: 'INSUFFICIENT_DATA',
          },
        ],
        meta: { suppressionThreshold: 10, roleScope: 'org_staff', organizationId: orgId },
      };
    }
    const isDifficulty = reportCode === 'COHORT_PULSE_DIFFICULTY';
    return {
      reportCode,
      periodBucket,
      bucketType: 'month',
      correctionVersion: Number(searchParams.get('correctionVersion') || 1),
      finalized: true,
      cells: [
        {
          id: '50',
          label: 'Cohort Alpha',
          value: isDifficulty ? 0.35 : 3.9,
          metrics: { cohortPoolLabel: 'Cohort Alpha', meanConfidence: 3.9, difficultyRate: 0.35 },
          distinctContributorsCount: 14,
          suppressed: false,
          suppression: null,
          suppressionState: 'visible',
          status: 'AVAILABLE',
        },
        {
          id: '51',
          label: 'Cohort Beta',
          value: null,
          metrics: null,
          distinctContributorsCount: null,
          suppressed: true,
          suppression: 'primary',
          suppressionState: 'primary_suppressed',
          status: 'INSUFFICIENT_DATA',
        },
      ],
      meta: { suppressionThreshold: 10, roleScope: reportCode === 'ORG_COMPARABLE_COHORT_PULSE' ? 'employer' : 'org_staff' },
    };
  }
  const marketSources = [];
  const importBatches = [];
  const importBatchRows = new Map();
  let nextImportBatchId = 1;
  // Same rule as the Backend: exact name, code or alias of an active entry; the rest is reported.
  function matchMockTaxonomy({ status, mapped }) {
    const same = (left, right) => String(left ?? '').trim().toLowerCase() === String(right ?? '').trim().toLowerCase();
    if (status !== 'new_eligible') return { taxonomy: { role: null, skills: [] }, warnings: [] };
    const warnings = [];
    const roleText = String(mapped.role ?? '').trim();
    const role = roleText
      ? taxonomy.roles.find((item) => item.status === 'active' && (same(item.name, roleText) || same(item.code, roleText))) ?? null : null;
    if (roleText && !role) warnings.push({ code: 'ROLE_NOT_RECOGNIZED', field: 'role', values: [roleText] });
    const skills = [];
    const unknown = [];
    for (const text of String(mapped.skills_raw ?? '').split(/[,;|\r\n]+/u).map((item) => item.trim()).filter(Boolean)) {
      const aliasId = taxonomy.aliases.find((item) => same(item.aliasDisplay, text))?.canonicalSkillId;
      const skill = taxonomy.skills.find((item) => item.status === 'active' && (same(item.name, text) || same(item.code, text) || (aliasId && String(aliasId) === item.id)));
      if (!skill) unknown.push(text);
      else if (!skills.some((item) => item.id === skill.id)) skills.push({ id: skill.id, name: skill.name });
    }
    if (unknown.length > 0) warnings.push({ code: 'SKILLS_NOT_RECOGNIZED', field: 'skills_raw', values: unknown });
    return { taxonomy: { role: role ? { id: role.id, code: role.code, name: role.name } : null, skills }, warnings };
  }
  const taxonomy = {
    roles: [
      { id: '1', code: 'software-engineer', name: 'Software Engineer', domainTrack: 'software_engineering', status: 'active' },
      { id: '2', code: 'backend-engineer', name: 'Backend Engineer', domainTrack: 'software_engineering', status: 'active' },
    ],
    skills: [
      { id: '1', code: 'javascript', name: 'JavaScript', category: 'Programming', status: 'active' },
      { id: '2', code: 'sql', name: 'SQL', category: 'Data & Databases', status: 'active' },
      { id: '3', code: 'nodejs', name: 'Node.js', category: 'Backend', status: 'active' },
    ],
    aliases: [],
    // One waiting proposal from another administrator, so that the review can be shown.
    proposals: [
      { id: '900', proposalKind: 'new_skill', proposedTerm: 'Docker', targetSkillId: null, targetRoleId: null, originType: 'manual', status: 'pending_human_review', change: { code: 'docker', category: 'DevOps' }, proposedByName: 'Demo second administrator', isOwn: false, createdAt: '2026-12-01T00:00:00.000Z' },
    ],
    requirements: [
      { canonicalRoleId: '1', canonicalSkillId: '1', importanceTier: 'core_required', weightPct: 40 },
      { canonicalRoleId: '1', canonicalSkillId: '2', importanceTier: 'core_required', weightPct: 35 },
      { canonicalRoleId: '1', canonicalSkillId: '3', importanceTier: 'nice_to_have', weightPct: 25 },
      { canonicalRoleId: '2', canonicalSkillId: '2', importanceTier: 'core_required', weightPct: 50 },
      { canonicalRoleId: '2', canonicalSkillId: '3', importanceTier: 'core_required', weightPct: 50 },
    ],
  };
  function proposeTaxonomyChange(config, body) {
    const kind = String(body?.proposalKind ?? '');
    const term = String(body?.proposedTerm ?? '').trim();
    const role = taxonomy.roles.find((item) => item.id === String(body?.targetRoleId));
    const skill = taxonomy.skills.find((item) => item.id === String(body?.targetSkillId));
    const alias = taxonomy.aliases.find((item) => item.id === String(body?.aliasId));
    const sameName = (list) => list.find((item) => item.name.toLowerCase() === term.toLowerCase());
    const entry = kind.endsWith('role') ? role : skill;
    const valid = {
      new_skill: term, new_role: term, alias_to_skill: term && skill, remove_alias: alias,
      add_requirement: role && skill, remove_requirement: role && skill,
      edit_role: role, edit_skill: skill, retire_role: role, retire_skill: skill, restore_role: role, restore_skill: skill,
    }[kind];
    if (!valid) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Check the taxonomy proposal fields.');
    if (['new_skill', 'new_role', 'alias_to_skill'].includes(kind)) {
      const existing = sameName(taxonomy.skills) ?? sameName(taxonomy.roles);
      if (existing) return fail(axios, config, 409, 'TAXONOMY_TERM_EXISTS', 'That name is already in the catalogue', [{ field: 'proposedTerm', issue: taxonomy.roles.includes(existing) ? 'ROLE' : 'SKILL', message: existing.name }]);
    }
    const change = Object.fromEntries(['code', 'category', 'domainTrack', 'name', 'importanceTier', 'weightPct', 'aliasId', 'replacementId'].filter((key) => body[key] != null).map((key) => [key, body[key]]));
    const item = {
      id: String(Date.now() + taxonomy.proposals.length), proposalKind: kind,
      proposedTerm: term || alias?.alias || (kind.endsWith('requirement') ? `${role.name} – ${skill.name}` : entry?.name),
      targetRoleId: role?.id ?? null, targetSkillId: skill?.id ?? alias?.canonicalSkillId ?? null,
      targetRoleName: role?.name ?? null, targetSkillName: skill?.name ?? null,
      change, originType: 'manual', status: 'pending_human_review', isOwn: true, createdAt: new Date().toISOString(),
    };
    taxonomy.proposals.push(item);
    return response(config, 201, item);
  }

  function applyTaxonomyChange({ proposalKind, proposedTerm, targetRoleId, targetSkillId, change }) {
    const nextId = (list) => String(list.length + 101);
    const code = () => change.code ?? proposedTerm.toLowerCase().replace(/[^a-z0-9]+/gu, '-');
    if (proposalKind === 'new_skill') taxonomy.skills.push({ id: nextId(taxonomy.skills), code: code(), name: proposedTerm, category: change.category ?? null, status: 'active' });
    if (proposalKind === 'new_role') taxonomy.roles.push({ id: nextId(taxonomy.roles), code: code(), name: proposedTerm, domainTrack: change.domainTrack ?? 'software_engineering', status: 'active' });
    if (proposalKind === 'alias_to_skill') taxonomy.aliases.push({ id: nextId(taxonomy.aliases), canonicalSkillId: targetSkillId, alias: proposedTerm });
    const onRole = proposalKind.endsWith('role');
    const entry = (onRole ? taxonomy.roles : taxonomy.skills).find((item) => item.id === (onRole ? targetRoleId : targetSkillId));
    if (proposalKind.startsWith('edit_')) Object.assign(entry, onRole ? { name: change.name, domainTrack: change.domainTrack } : { name: change.name, category: change.category ?? null });
    if (proposalKind.startsWith('retire_')) entry.status = 'deprecated';
    if (proposalKind.startsWith('restore_')) entry.status = 'active';
    if (proposalKind === 'remove_alias') taxonomy.aliases = taxonomy.aliases.filter((item) => item.id !== String(change.aliasId));
    if (proposalKind === 'add_requirement') taxonomy.requirements.push({ canonicalRoleId: targetRoleId, canonicalSkillId: targetSkillId, importanceTier: change.importanceTier, weightPct: Number(change.weightPct) });
    if (proposalKind === 'remove_requirement') taxonomy.requirements = taxonomy.requirements.filter((item) => !(item.canonicalRoleId === targetRoleId && item.canonicalSkillId === targetSkillId));
  }

  const watchlists = [];
  const jobs = [{ skillIds: ['1'], id: 'demo-job-1', title: 'Software Engineer (sample)', companyName: 'Demo employer', canonicalRole: { id: '1', code: 'software-engineer', name: 'Software Engineer' }, itDomain: 'SE', careerLevel: 'junior', geography: 'vn_eligible_remote', locationLabel: 'Remote for Vietnam', sourceName: 'LearnLoop synthetic fixture', sourceKind: 'synthetic', collectedAt: '2026-12-01T00:00:00.000Z', sourcePublishedAt: null, sourceUpdatedAt: null, freshnessStatus: 'unknown' }];

  function sourceAllowed(status, source) {
    if (status === 'verified_active') return ['candidate', 'hidden'].includes(source.status)
      && source.rubric?.length === 9 && source.rubric.every((item) => item.result === 'pass');
    if (status === 'hidden') return ['candidate', 'verified_active'].includes(source.status);
    if (status === 'archived') return ['candidate', 'verified_active', 'hidden'].includes(source.status);
    if (status === 'rejected') return source.status === 'candidate'
      && source.rubric?.some((item) => item.criterion === 'tos_legal' && item.result === 'fail');
    return false;
  }

  function headerValue(headers, name) {
    if (!headers) return undefined;
    if (typeof headers.get === 'function') return headers.get(name) ?? headers.get(name.toLowerCase());
    const target = name.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === target) return value;
    }
    return undefined;
  }

  function parseMockCsv(rawText) {
    const text = String(rawText || '').replace(/^\uFEFF/, '');
    const records = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') i += 1;
        row.push(cell);
        cell = '';
        if (row.some((value) => value !== '')) records.push(row);
        row = [];
      } else {
        cell += ch;
      }
    }
    if (inQuotes) return { error: { code: 'VALIDATION_ERROR', message: 'CSV syntax is invalid' } };
    row.push(cell);
    if (row.some((value) => value !== '')) records.push(row);
    if (records.length === 0) return { error: { code: 'CSV_MAPPING_INVALID', message: 'CSV must contain a header row' } };
    const headers = records[0];
    const dataRows = records.slice(1);
    const seen = new Set();
    for (const header of headers) {
      const norm = String(header).normalize('NFC').trim().toLocaleLowerCase('en-US');
      if (!norm || seen.has(norm)) return { error: { code: 'CSV_MAPPING_INVALID', message: 'CSV headers must be non-empty and unique' } };
      seen.add(norm);
    }
    if (dataRows.some((r) => r.length !== headers.length)) {
      return { error: { code: 'VALIDATION_ERROR', message: 'CSV rows must have the same number of fields as the header' } };
    }
    if (dataRows.length > 5_000) return { error: { status: 413, code: 'CSV_ROW_LIMIT_EXCEEDED', message: 'CSV exceeds the 5,000 data row limit' } };
    return { headers, rows: dataRows };
  }

  function parseMockImportTimestamp(value) {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) return null;
    const cal = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (cal) {
      const [, y, m, d] = cal.map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
      return `${trimmed} 00:00:00.000`;
    }
    const iso = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|z|([+-])(\d{2}):(\d{2}))$/.exec(trimmed);
    if (!iso) return null;
    const [, yStr, mStr, dStr, hhStr, mmStr, ssStr, msStr = '', tzFull, sign, offHStr, offMStr] = iso;
    const y = Number(yStr); const m = Number(mStr); const d = Number(dStr);
    const hh = Number(hhStr); const mm = Number(mmStr); const ss = Number(ssStr); const ms = Number(msStr.padEnd(3, '0'));
    const probe = new Date(Date.UTC(y, m - 1, d, hh, mm, ss, ms));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d
      || probe.getUTCHours() !== hh || probe.getUTCMinutes() !== mm || probe.getUTCSeconds() !== ss) return null;
    let offsetMs = 0;
    if (tzFull.toUpperCase() !== 'Z') {
      const offH = Number(offHStr); const offM = Number(offMStr);
      if (offH > 23 || offM > 59) return null;
      offsetMs = (sign === '+' ? 1 : -1) * (offH * 60 + offM) * 60_000;
    }
    return new Date(probe.getTime() - offsetMs).toISOString().slice(0, 23).replace('T', ' ');
  }

  function canonicalizeMockUrl(raw) {
    try {
      const parsed = new URL(String(raw ?? '').trim());
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
      parsed.hash = '';
      for (const key of [...parsed.searchParams.keys()]) {
        const lower = key.toLowerCase();
        if (lower.startsWith('utm_') || ['fbclid', 'gclid', 'dclid', 'msclkid', 'mc_cid', 'mc_eid', 'igshid'].includes(lower)) {
          parsed.searchParams.delete(key);
        }
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }
  const onboardingProgress = new Map();
  const onboardingDismissals = new Set();
  const growthProfile = {
    headline: 'Sample Learner — Full-Stack Track',
    bio: 'Hồ sơ người học theo dõi kỹ năng và minh chứng.',
    headlineVisibility: 'private',
    bioVisibility: 'private',
  };
  const GROWTH_VISIBILITIES = new Set(['private', 'org_reviewers', 'public_in_community']);
  const SKILL_CHECK_DISCLAIMER = 'Tự đánh giá kỹ năng chỉ mang tính tham khảo, không phải là chứng chỉ hoặc văn bằng chuyên môn.';
  const REVIEW_ORG_ID = '11111111-1111-4111-8111-111111111111';
  let nextGrowthGoalId = 2;
  let nextUserSkillId = 3;
  let nextEvidenceId = 4;
  let nextAttemptId = 1;
  let nextRoadmapId = 2;
  let nextRoadmapItemId = 4;
  let nextJournalId = 103;
  let nextConsentId = 2;

  const growthGoals = [
    {
      id: 'goal-1',
      ownerUserId: 'mock-user-01',
      canonicalRoleId: '1',
      roleCode: 'software-engineer',
      roleName: 'Software Engineer',
      domainTrack: 'software_engineering',
      currentLevel: 'intermediate',
      targetDate: '2027-06-30',
      weeklyTimeBudget: 12,
      isPrimary: true,
      status: 'active',
    },
  ];
  const growthSkills = [
    {
      id: 'us-1',
      ownerUserId: 'mock-user-01',
      ownerDisplayName: 'Sample Learner',
      canonicalSkillId: '1',
      skillCode: 'javascript',
      skillName: 'JavaScript',
      proficiencyLevel: 'intermediate',
      verificationStatus: 'self_reported',
    },
    {
      id: 'us-2',
      ownerUserId: 'mock-user-01',
      ownerDisplayName: 'Sample Learner',
      canonicalSkillId: '2',
      skillCode: 'sql',
      skillName: 'SQL',
      proficiencyLevel: 'beginner',
      verificationStatus: 'assessed',
    },
  ];
  const growthEvidences = [
    {
      id: 'ev-1',
      userSkillId: 'us-1',
      ownerUserId: 'mock-user-01',
      ownerDisplayName: 'Sample Learner',
      skillName: 'JavaScript',
      title: 'Ứng dụng Quản lý Học tập (GitHub)',
      evidenceType: 'github',
      evidenceUrl: 'https://github.com/example/learnloop-demo-app',
      description: 'Xây dựng API Express và giao diện React với kiểm thử tự động cơ bản.',
      completedOn: '2026-11-28',
      reviewStatus: 'unreviewed',
      visibility: 'org_reviewers',
      hasReview: false,
      sharedOrganizationPublicIds: [REVIEW_ORG_ID],
      latestReview: null,
    },
    {
      id: 'ev-2',
      userSkillId: 'us-1',
      ownerUserId: 'mock-user-01',
      ownerDisplayName: 'Sample Learner',
      skillName: 'JavaScript',
      title: 'Thư viện tiện ích xử lý chuỗi',
      evidenceType: 'public_demo',
      evidenceUrl: 'https://example.test/js-string-utils',
      description: 'Minh chứng mẫu cho quy trình phản hồi chỉnh sửa của Giảng viên.',
      completedOn: '2026-11-15',
      reviewStatus: 'needs_revision',
      visibility: 'org_reviewers',
      hasReview: true,
      sharedOrganizationPublicIds: [REVIEW_ORG_ID, 'mock-org-01'],
      latestReview: {
        outcome: 'needs_revision',
        comment: 'Vui lòng bổ sung mô tả trường hợp biên và liên kết README để hoàn tất duyệt.',
        reviewedAt: '2026-12-01T09:30:00.000Z',
      },
    },
    {
      id: 'ev-3',
      userSkillId: 'us-2',
      ownerUserId: 'mock-user-01',
      ownerDisplayName: 'Sample Learner',
      skillName: 'SQL',
      title: 'Báo cáo Truy vấn & Chỉ mục SQL',
      evidenceType: 'external_document',
      evidenceUrl: 'https://example.test/sql-indexing-notes',
      description: 'Phân tích kế hoạch thực thi EXPLAIN trên dữ liệu tổng hợp.',
      completedOn: '2026-12-02',
      reviewStatus: 'unreviewed',
      visibility: 'org_reviewers',
      hasReview: false,
      sharedOrganizationPublicIds: [REVIEW_ORG_ID],
      latestReview: null,
    },
  ];
  const SKILL_CHECK_CATALOG = {
    javascript: {
      code: 'js-core-v1',
      version: 1,
      title: 'Kiểm tra nền tảng JavaScript',
      passingScorePct: 70,
      questions: [
        {
          id: 'q1',
          prompt: 'Phương thức nào tạo ra một mảng mới chứa các phần tử thỏa mãn điều kiện?',
          options: [
            { id: 'a', label: 'Array.prototype.filter()' },
            { id: 'b', label: 'Array.prototype.forEach()' },
            { id: 'c', label: 'Array.prototype.push()' },
          ],
          correctOptionId: 'a',
        },
        {
          id: 'q2',
          prompt: 'Từ khóa nào khai báo biến có phạm vi khối (block scope) và không thể gán lại tham chiếu?',
          options: [
            { id: 'a', label: 'var' },
            { id: 'b', label: 'const' },
            { id: 'c', label: 'global' },
          ],
          correctOptionId: 'b',
        },
        {
          id: 'q3',
          prompt: 'Promise.all() trả về trạng thái rejected khi nào?',
          options: [
            { id: 'a', label: 'Khi chỉ một Promise trong danh sách bị rejected' },
            { id: 'b', label: 'Khi tất cả Promise trong danh sách bị rejected' },
            { id: 'c', label: 'Khi không có Promise nào hoàn tất sau 1 giây' },
          ],
          correctOptionId: 'a',
        },
      ],
      reviewGuidance: [
        'Ôn lại sự khác nhau giữa filter, map và forEach.',
        'Thực hành phạm vi khối (let/const) và xử lý lỗi bất đồng bộ với Promise.',
      ],
    },
    sql: {
      code: 'sql-core-v1',
      version: 1,
      title: 'Kiểm tra nền tảng SQL',
      passingScorePct: 70,
      questions: [
        {
          id: 'q1',
          prompt: 'Mệnh đề nào lọc các nhóm dữ liệu sau khi đã thực hiện GROUP BY?',
          options: [
            { id: 'a', label: 'WHERE' },
            { id: 'b', label: 'HAVING' },
            { id: 'c', label: 'ORDER BY' },
          ],
          correctOptionId: 'b',
        },
        {
          id: 'q2',
          prompt: 'LEFT JOIN giữ lại tất cả bản ghi từ bảng nào?',
          options: [
            { id: 'a', label: 'Bảng bên trái' },
            { id: 'b', label: 'Bảng bên phải' },
            { id: 'c', label: 'Chỉ các bản ghi khớp ở cả hai bảng' },
          ],
          correctOptionId: 'a',
        },
        {
          id: 'q3',
          prompt: 'Mục tiêu chính của việc sử dụng câu lệnh tham số hóa (parameterized queries) là gì?',
          options: [
            { id: 'a', label: 'Tự động xóa dữ liệu trùng lặp' },
            { id: 'b', label: 'Ngăn chặn lỗ hổng SQL Injection' },
            { id: 'c', label: 'Bỏ qua bước kiểm tra khóa ngoại' },
          ],
          correctOptionId: 'b',
        },
      ],
      reviewGuidance: [
        'Phân biệt thứ tự thực thi giữa WHERE, GROUP BY và HAVING.',
        'Luôn dùng parameterized queries khi làm việc với đầu vào người dùng.',
      ],
    },
  };
  const skillCheckAttempts = [];
  const skillCheckIdempotency = new Map();
  const growthRoadmaps = [
    {
      id: 'rm-1',
      ownerUserId: 'mock-user-01',
      title: 'Lộ trình Kỹ sư phần mềm',
      careerGoalId: 'goal-1',
      createdAt: '2026-11-20T08:00:00.000Z',
    },
  ];
  const roadmapItemsById = new Map([
    ['rm-1', [
      { id: 'rmi-1', roadmapId: 'rm-1', title: 'Củng cố bất đồng bộ JavaScript & kiểm thử đơn vị', status: 'in_progress', priority: 'high', dueDate: '2027-01-31', sortOrder: 1 },
      { id: 'rmi-2', roadmapId: 'rm-1', title: 'Thiết kế schema chuẩn hóa & truy vấn SQL JOIN', status: 'not_started', priority: 'high', dueDate: '2027-02-28', sortOrder: 2 },
      { id: 'rmi-3', roadmapId: 'rm-1', title: 'Xây dựng API REST cơ bản bằng Node.js', status: 'completed', priority: 'medium', dueDate: '2026-12-10', sortOrder: 3 },
    ]],
  ]);
  const growthJournals = [
    {
      id: '101',
      ownerUserId: 'mock-user-01',
      title: 'Học tập tuần 1 — Kiến trúc Backend',
      body: 'Tổng kết các nguyên tắc tách tầng service, repository và kiểm tra quyền phía máy chủ (dữ liệu mẫu tổng hợp).',
      createdAt: '2026-12-01T08:00:00.000Z',
    },
    {
      id: '102',
      ownerUserId: 'mock-user-01',
      title: 'Ghi chú ôn tập SQL tuần 2',
      body: 'Nhật ký hoàn toàn riêng tư, chưa chia sẻ với bất kỳ tổ chức hay người hướng dẫn nào.',
      createdAt: '2026-12-08T08:00:00.000Z',
    },
  ];
  const journalConsents = [
    {
      consentId: 'consent-1',
      journalId: '101',
      ownerUserId: 'mock-user-01',
      granteeUserId: '55555555-5555-4555-8555-555555555555',
      grantee: { publicId: '55555555-5555-4555-8555-555555555555', displayName: 'Sample Instructor' },
      orgId: 'mock-org-01',
      purpose: 'mentoring',
      status: 'active',
      createdAt: '2026-12-20T00:00:00.000Z',
    },
  ];

  function toEvidenceDto(ev) {
    return {
      id: ev.id,
      userSkillId: ev.userSkillId,
      title: ev.title,
      evidenceType: ev.evidenceType,
      evidenceUrl: ev.evidenceUrl,
      description: ev.description,
      completedOn: ev.completedOn,
      reviewStatus: ev.reviewStatus,
      visibility: ev.visibility,
      hasReview: ev.hasReview,
      sharedOrganizationPublicIds: [...ev.sharedOrganizationPublicIds],
      latestReview: ev.latestReview ? { ...ev.latestReview } : null,
    };
  }

  function validateSafeMockHttpUrl(raw) {
    try {
      const parsed = new URL(String(raw ?? '').trim());
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }

  return async (config) => {
    if (latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, latencyMs));
    const url = new URL(config.url || '', `http://mock.local${config.baseURL || '/api/v1'}`);
    for (const [key, value] of Object.entries(config.params || {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    const path = url.pathname.replace(/^\/api\/v1/, '') || '/';
    const method = String(config.method || 'get').toLowerCase();
    let body = config.data;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { body = {}; }
    }

    if (typeof scenarioForRequest === 'function') {
      const scenario = await scenarioForRequest({ path, method, body, config });
      if (scenario?.type === 'network') {
        return Promise.reject(new axios.AxiosError('Mock network failure', axios.AxiosError.ERR_NETWORK, config));
      }
      if (scenario?.type === 'error') {
        return fail(
          axios,
          config,
          Number.isInteger(scenario.status) ? scenario.status : 500,
          scenario.code || 'SERVICE_UNAVAILABLE',
          scenario.message || 'The mock service failed.',
          scenario.details,
        );
      }
      if (scenario?.type === 'response') {
        return response(config, Number.isInteger(scenario.status) ? scenario.status : 200, scenario.data ?? {});
      }
    }

    if (method === 'post' && path === '/auth/login') {
      if (!body?.email || !body?.password) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Check the required fields.', [
          { field: 'email', issue: 'VALIDATION_ERROR', message: 'Enter an email address.' },
        ]);
      }
      const normalizedEmail = String(body.email).trim().toLowerCase();
      const matched = users.find((user) => user.email === normalizedEmail);
      if (matched && matched.status === 'disabled_pseudonymized') {
        return fail(axios, config, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
      }
      if (matched && matched.status === 'suspended') {
        return fail(axios, config, 403, 'ACCOUNT_SUSPENDED', 'Account is suspended.');
      }
      // If a known seed user was pseudonymized, email is now '[Deleted]' so it won't match.
      if (normalizedEmail === 'learner@example.test' && !matched) {
        return fail(axios, config, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
      }
      authenticated = true;
      activeEmail = normalizedEmail;
      orgAdmin = normalizedEmail === 'org-admin@example.test';
      platformAdmin = Boolean(matched?.platformRoles.includes('platform_admin'));
      accessTokenVersion += 1;
      return response(config, 200, {
        accessToken: `mock-access-${accessTokenVersion}`,
        tokenType: 'Bearer',
        expiresIn: 900,
        user: publicUserOf(matched, normalizedEmail),
        platformRoles: matched ? [...matched.platformRoles] : [],
        orgContexts: [...contextsForActiveUser()],
      });
    }
    if (path.startsWith('/me/notifications')) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const summary = () => {
        const unread = mockNotifications.filter((item) => !item.read);
        return { unread: unread.length, latestUnreadId: unread[0]?.id ?? null, feedbackUpdates: 0, casesWaiting: [], sentFeedback: true, proposalOrganizations: [] };
      };
      if (method === 'get' && path === '/me/notifications/summary') return response(config, 200, summary());
      if (method === 'get' && path === '/me/notifications') {
        const unreadOnly = String(config.params?.unread ?? url.searchParams.get('unread')) === 'true';
        const result = response(config, 200, mockNotifications.filter((item) => !unreadOnly || !item.read).map((item) => ({ ...item })));
        result.data.pagination = { limit: 20, hasMore: false, nextBefore: null };
        return result;
      }
      if (method === 'post' && path === '/me/notifications/read') {
        if (!Array.isArray(body?.ids) && !body?.upToId) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Choose the notices to mark.');
        for (const item of mockNotifications) if (body.ids?.includes(item.id) || (body.upToId && Number(item.id) <= Number(body.upToId))) item.read = true;
        return response(config, 200, summary());
      }
    }
    if (method === 'post' && path === '/auth/register') {
      return response(config, 201, { accepted: true });
    }
    if (method === 'post' && path === '/auth/verify-email') {
      return body?.token ? response(config, 200, { verified: true }) : fail(axios, config, 422, 'VALIDATION_ERROR', 'A verification token is required.');
    }
    if (method === 'post' && path === '/auth/verify-email/resend') {
      return response(config, 202, { accepted: true });
    }
    if (method === 'post' && path === '/auth/password-reset/request') {
      return response(config, 202, { accepted: true });
    }
    if (method === 'post' && path === '/auth/password-reset/confirm') {
      return body?.token && body?.newPassword
        ? response(config, 200, { passwordReset: true })
        : fail(axios, config, 422, 'VALIDATION_ERROR', 'Check the required fields.');
    }
    if (method === 'post' && path === '/auth/refresh') {
      if (!authenticated) return fail(axios, config, 401, 'SESSION_EXPIRED', 'Mock session expired.');
      accessTokenVersion += 1;
      return response(config, 200, { accessToken: `mock-access-${accessTokenVersion}`, tokenType: 'Bearer', expiresIn: 900 });
    }
    if (method === 'post' && path === '/auth/logout') {
      authenticated = false;
      activeEmail = null;
      orgAdmin = false;
      platformAdmin = false;
      return response(config, 200, { loggedOut: true });
    }
    if (method === 'post' && path === '/auth/logout-all') {
      authenticated = false;
      activeEmail = null;
      orgAdmin = false;
      platformAdmin = false;
      return response(config, 200, { loggedOutAll: true });
    }
    if (method === 'get' && path === '/me/contexts') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const matched = activeUserRecord();
      return response(config, 200, {
        user: publicUserOf(matched, activeEmail || MOCK_USER.email),
        platformRoles: matched ? [...matched.platformRoles] : (platformAdmin ? ['platform_admin'] : []),
        orgContexts: [...contextsForActiveUser()],
      });
    }

    if (method === 'get' && path === '/users/me/closure-preview') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const target = activeUserRecord();
      return target ? response(config, 200, closurePreviewOf(target)) : fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'User account not found.');
    }
    if (method === 'post' && path === '/users/me/password') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!verifyMockPassword(body?.currentPassword)) return fail(axios, config, 401, 'STEP_UP_REQUIRED', 'Password confirmation is required.');
      if (body.newPassword === body.currentPassword) return fail(axios, config, 422, 'PASSWORD_UNCHANGED', 'The new password is the same as the current one.');
      // Sample accounts keep their password: the mock only shows how the screen behaves.
      return response(config, 200, { passwordChanged: true, accessToken: 'mock-access-token-after-password-change', tokenType: 'Bearer', expiresIn: 900 });
    }

    if (method === 'post' && path === '/users/me/delete-request') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (getHeader(config.headers, 'X-CSRF-Protection') !== '1') {
        return fail(axios, config, 403, 'CSRF_HEADER_MISSING', 'Missing X-CSRF-Protection header.');
      }
      if (body?.confirmation !== true || typeof body?.currentPassword !== 'string' || !body.currentPassword) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Confirm account closure and enter your current password.');
      }
      if (!verifyMockPassword(body.currentPassword)) {
        return fail(axios, config, 401, 'STEP_UP_REQUIRED', 'Password confirmation is required.');
      }
      const target = activeUserRecord();
      if (!target || target.status !== 'active') {
        return fail(axios, config, 409, 'INVALID_STATE_TRANSITION', 'Only an active account can be closed.');
      }
      if (isLastActivePlatformAdmin(target) || isLastActiveOrgAdmin(target)) {
        return fail(axios, config, 409, 'LAST_ADMIN_PROTECTED', 'The last active administrator cannot close their account.');
      }
      target.status = 'disabled_pseudonymized';
      target.displayName = '[Deleted User]';
      target.email = '[Deleted]';
      target.orgAdminOf = [];
      target.platformRoles = [];
      authenticated = false;
      activeEmail = null;
      return response(config, 200, { status: 'disabled_pseudonymized' });
    }

    if (method === 'get' && path === '/admin/orgs') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      const status = url.searchParams.get('status') || '';
      const sort = url.searchParams.get('sort') || 'name';
      const direction = url.searchParams.get('direction') === 'desc' ? -1 : 1;
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 20)));
      const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
      let filtered = orgs.filter((org) => {
        if (status && org.status !== status) return false;
        if (search && !org.name.toLowerCase().includes(search) && org.organizationPublicId !== url.searchParams.get('search')?.trim()) return false;
        return true;
      });
      filtered = [...filtered].sort((a, b) => {
        const key = sort === 'status' ? 'status' : sort === 'createdAt' ? 'createdAt' : 'name';
        return String(a[key]).localeCompare(String(b[key])) * direction;
      });
      return response(
        config,
        200,
        filtered.slice(offset, offset + limit).map(toOrgDto),
        { limit, offset, total: filtered.length },
      );
    }

    if (method === 'post' && path === '/admin/orgs') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      if (!name || typeof body?.stepUpPassword !== 'string' || !body.stepUpPassword) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Organization name and password are required.');
      }
      if (!verifyMockPassword(body.stepUpPassword)) {
        return fail(axios, config, 401, 'STEP_UP_REQUIRED', 'Password confirmation is required.');
      }
      const idSuffix = String(orgCounter++).padStart(12, '0');
      const created = {
        organizationPublicId: `99999999-9999-4999-8999-${idSuffix}`,
        name,
        status: 'draft',
        createdAt: new Date().toISOString(),
      };
      orgs.push(created);
      return response(config, 201, { organizationId: created.organizationPublicId, name: created.name, status: created.status });
    }

    const adminOrgStatusMatch = path.match(/^\/admin\/orgs\/([^/]+)\/status$/u);
    if (method === 'patch' && adminOrgStatusMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const orgId = adminOrgStatusMatch[1];
      if (!UUID_PATTERN.test(orgId)) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Organization not found.');
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
      if (!['approved', 'suspended'].includes(body?.status) || !reason || typeof body?.stepUpPassword !== 'string' || !body.stepUpPassword) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Valid status, reason, and password are required.');
      }
      if (!verifyMockPassword(body.stepUpPassword)) {
        return fail(axios, config, 401, 'STEP_UP_REQUIRED', 'Password confirmation is required.');
      }
      const org = orgs.find((item) => item.organizationPublicId === orgId);
      if (!org) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Organization not found.');
      if (!ORG_TRANSITIONS.has(`${org.status}:${body.status}`)) {
        return fail(axios, config, 409, 'INVALID_STATE_TRANSITION', 'Organization status transition is not allowed.');
      }
      if (body.status === 'approved' && activeVerifiedOrgAdminCount(org.organizationPublicId) < 1) {
        return fail(axios, config, 409, 'ORG_ADMIN_REQUIRED', 'An active, verified Organization Admin is required before approval.');
      }
      org.status = body.status;
      return response(config, 200, { organizationId: org.organizationPublicId, status: org.status });
    }

    const adminOrgAdminListMatch = path.match(/^\/admin\/orgs\/([^/]+)\/org-admins(\/revoke)?$/u);
    if (adminOrgAdminListMatch && ((method === 'get' && !adminOrgAdminListMatch[2]) || (method === 'post' && adminOrgAdminListMatch[2]))) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const org = orgs.find((item) => item.organizationPublicId === adminOrgAdminListMatch[1]);
      if (!org) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Organization not found.');
      const admins = users.filter((item) => item.orgAdminOf.includes(org.organizationPublicId));
      if (method === 'get') return response(config, 200, admins.map((item) => ({ userId: item.userPublicId, displayName: item.displayName, email: item.email, status: item.status })));
      const target = admins.find((item) => item.userPublicId === body?.userId);
      if (!target) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Organization Admin not found.');
      if (!body?.reason || !verifyMockPassword(body?.stepUpPassword)) return fail(axios, config, 401, 'STEP_UP_REQUIRED', 'Password confirmation is required.');
      if (org.status !== 'draft' && admins.length < 2) return fail(axios, config, 409, 'LAST_ORG_ADMIN_PROTECTED', 'Appoint another Organization Admin first.');
      target.orgAdminOf = target.orgAdminOf.filter((id) => id !== org.organizationPublicId);
      return response(config, 200, { organizationId: org.organizationPublicId, userId: target.userPublicId });
    }

    const adminOrgAdminMatch = path.match(/^\/admin\/orgs\/([^/]+)\/org-admins$/u);
    if (method === 'post' && adminOrgAdminMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const orgId = adminOrgAdminMatch[1];
      if (!UUID_PATTERN.test(orgId)) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Organization not found.');
      if (!UUID_PATTERN.test(String(body?.userId ?? '')) || typeof body?.stepUpPassword !== 'string' || !body.stepUpPassword) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Valid userId UUID and password are required.');
      }
      if (!verifyMockPassword(body.stepUpPassword)) {
        return fail(axios, config, 401, 'STEP_UP_REQUIRED', 'Password confirmation is required.');
      }
      const org = orgs.find((item) => item.organizationPublicId === orgId);
      const targetUser = users.find((item) => item.userPublicId === body.userId);
      if (!org || !targetUser || targetUser.status !== 'active' || !targetUser.emailVerified) {
        return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Organization or eligible user was not found.');
      }
      if (targetUser.orgAdminOf.includes(org.organizationPublicId)) {
        return fail(axios, config, 409, 'DUPLICATE_ORG_ADMIN', 'User is already an active Organization Admin.');
      }
      targetUser.orgAdminOf.push(org.organizationPublicId);
      return response(config, 200, {
        organizationId: org.organizationPublicId,
        userId: targetUser.userPublicId,
        roleCode: 'ORG_ADMIN',
        membershipStatus: 'active',
      });
    }

    // The mock has no second approver: it shows the counts and an empty queue.
    if (method === 'get' && path === '/admin/governance') {
      const count = (role) => users.filter((user) => user.status === 'active' && user.platformRoles.includes(role)).length;
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      return response(config, 200, { activeAdmins: count('platform_admin'), activeModerators: count('platform_moderator'), escalatedReportsWaiting: 0, escalatedReportsHigh: 0, escalatedReportsUnclaimed: 0, escalatedReportsOverdue: 0, requests: [], closureRequests: [], incidents: [] });
    }
    if (method === 'get' && path === '/admin/users') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const searchRaw = (url.searchParams.get('search') || '').trim();
      const search = searchRaw.toLowerCase();
      const status = url.searchParams.get('status') || '';
      const emailVerified = url.searchParams.get('emailVerified');
      const platformRole = url.searchParams.get('platformRole') || '';
      const sort = url.searchParams.get('sort') || 'displayName';
      const direction = url.searchParams.get('direction') === 'desc' ? -1 : 1;
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 20)));
      const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
      let filtered = users.filter((user) => {
        if (status && user.status !== status) return false;
        if (emailVerified === 'true' && !user.emailVerified) return false;
        if (emailVerified === 'false' && user.emailVerified) return false;
        if (platformRole && !user.platformRoles.includes(platformRole)) return false;
        if (search && user.userPublicId !== searchRaw && !user.email.toLowerCase().includes(search) && !user.displayName.toLowerCase().includes(search)) return false;
        return true;
      });
      filtered = [...filtered].sort((a, b) => {
        const key = sort === 'createdAt' ? 'createdAt' : 'displayName';
        return String(a[key]).localeCompare(String(b[key])) * direction;
      });
      return response(
        config,
        200,
        filtered.slice(offset, offset + limit).map(toUserDto),
        { limit, offset, total: filtered.length },
      );
    }

    const adminClosureMatch = path.match(/^\/admin\/users\/([^/]+)\/(closure-preview|closure-requests)$/u);
    if (adminClosureMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const target = users.find((user) => user.userPublicId === adminClosureMatch[1] && user.status !== 'disabled_pseudonymized');
      if (!target) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'User account not found.');
      if (method === 'get' && adminClosureMatch[2] === 'closure-preview') return response(config, 200, closurePreviewOf(target));
      if (method === 'post' && adminClosureMatch[2] === 'closure-requests') return fail(axios, config, 409, 'QUORUM_UNAVAILABLE', 'Another active Platform Admin is needed to confirm this.');
    }

    // No sample account is the only owner of a group.
    if (method === 'get' && /^\/admin\/users\/[^/]+\/closure-successors$/u.test(path)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      return response(config, 200, []);
    }
    const adminUserRoleMatch = path.match(/^\/admin\/users\/([^/]+)\/platform-roles$/u);
    if (method === 'patch' && adminUserRoleMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const userId = adminUserRoleMatch[1];
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
      if (!UUID_PATTERN.test(userId)) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'User not found.');
      if (!['grant', 'revoke'].includes(body?.action) || body?.roleCode !== 'PLATFORM_MODERATOR' || !reason || typeof body?.stepUpPassword !== 'string' || !body.stepUpPassword) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Platform Moderator action is invalid.');
      }
      if (!verifyMockPassword(body.stepUpPassword)) {
        return fail(axios, config, 401, 'STEP_UP_REQUIRED', 'Password confirmation is required.');
      }
      const actor = activeUserRecord();
      const target = users.find((user) => user.userPublicId === userId);
      if (!target) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'User account not found.');
      if (actor && target.userPublicId === actor.userPublicId) {
        return fail(axios, config, 403, 'SELF_ELEVATION_FORBIDDEN', 'Platform Admin cannot change their own Platform Moderator grant.');
      }
      if (target.status !== 'active') return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'User account not found.');
      const hasRole = target.platformRoles.includes('platform_moderator');
      if (body.action === 'grant') {
        if (hasRole) return fail(axios, config, 409, 'PLATFORM_ROLE_ALREADY_ACTIVE', 'Platform Moderator is already active.');
        target.platformRoles.push('platform_moderator');
        return response(config, 200, { userId: target.userPublicId, roleCode: 'PLATFORM_MODERATOR', status: 'active' });
      }
      if (!hasRole) return fail(axios, config, 409, 'PLATFORM_ROLE_NOT_ACTIVE', 'Platform Moderator is not active.');
      target.platformRoles = target.platformRoles.filter((role) => role !== 'platform_moderator');
      return response(config, 200, { userId: target.userPublicId, roleCode: 'PLATFORM_MODERATOR', status: 'revoked' });
    }

    const adminUserStatusMatch = path.match(/^\/admin\/users\/([^/]+)\/status$/u);
    if (method === 'patch' && adminUserStatusMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const userId = adminUserStatusMatch[1];
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
      if (!UUID_PATTERN.test(userId)) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'User not found.');
      if (!['active', 'suspended'].includes(body?.status) || !reason || typeof body?.stepUpPassword !== 'string' || !body.stepUpPassword) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Valid status, reason, and password are required.');
      }
      if (!verifyMockPassword(body.stepUpPassword)) {
        return fail(axios, config, 401, 'STEP_UP_REQUIRED', 'Password confirmation is required.');
      }
      const target = users.find((user) => user.userPublicId === userId);
      if (!target) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'User account not found.');
      if (!USER_TRANSITIONS.has(`${target.status}:${body.status}`)) {
        return fail(axios, config, 409, 'INVALID_STATE_TRANSITION', 'Account status transition is not allowed.');
      }
      if (body.status !== 'active' && isLastActivePlatformAdmin(target)) {
        return fail(axios, config, 409, 'LAST_PLATFORM_ADMIN_PROTECTED', 'The last active Platform Admin cannot be suspended or closed.');
      }
      if (body.status !== 'active' && isLastActiveOrgAdmin(target)) {
        return fail(axios, config, 409, 'LAST_ORG_ADMIN_PROTECTED', 'The last active Organization Admin cannot be suspended or closed.');
      }
      target.status = body.status;
      const incident = body.status === 'suspended' && target.platformRoles.includes('platform_admin');
      return response(config, 200, { userId: target.userPublicId, status: target.status, ...(incident && { incidentCode: 'SC-20261221-SAMPLE' }) });
    }

    if (method === 'get' && path === '/platform-admin/audit-logs') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const result = response(config, 200, [{ auditId: 'mock-audit-01', actionType: 'PLATFORM_ORG_STATUS_CHANGED', actorKind: 'person', actorName: 'Sample Platform Admin', targetType: 'organization', targetName: 'Sample Learning Organization', organizationName: 'Sample Learning Organization', outcome: 'success', createdAt: '2026-12-21T09:00:00.000Z' }]);
      result.data.pagination = { limit: 20, offset: 0, total: 1 };
      return result;
    }
    const orgAuditMatch = path.match(/^\/orgs\/([^/]+)\/audit-logs$/u);
    if (method === 'get' && orgAuditMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!orgAdmin || orgAuditMatch[1] !== MOCK_ORG_ADMIN_CONTEXTS[0].organizationPublicId) return fail(axios, config, 403, 'FORBIDDEN', 'Organization Admin access is required.');
      const result = response(config, 200, [{ auditId: 'mock-audit-02', actionType: 'ORG_MEMBER_DIRECT_ASSIGNMENT', actorKind: 'person', actorName: 'Sample Org Admin', targetType: 'org_membership', targetName: 'Sample Learner', outcome: 'success', createdAt: '2026-12-21T09:00:00.000Z' }]);
      result.data.pagination = { limit: 20, offset: 0, total: 1 };
      return result;
    }
    const orgAssignmentMatch = path.match(/^\/orgs\/([^/]+)\/members$/u);
    if (method === 'get' && orgAssignmentMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!orgAdmin || orgAssignmentMatch[1] !== MOCK_ORG_ADMIN_CONTEXTS[0].organizationPublicId) return fail(axios, config, 403, 'FORBIDDEN', 'Organization Admin access is required.');
      const result = response(config, 200, [{ membershipId: '7', userPublicId: 'mock-user-01', displayName: 'Sample Learner', email: 'learner@example.test', roles: ['learner'] }]);
      result.data.pagination = { limit: 20, offset: 0, total: 1 };
      return result;
    }
    if (orgAssignmentMatch && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!orgAdmin || orgAssignmentMatch[1] !== MOCK_ORG_ADMIN_CONTEXTS[0].organizationPublicId) {
        return fail(axios, config, 403, 'FORBIDDEN', 'Organization Admin access is required.');
      }
      if (!body?.email || !Array.isArray(body?.roles) || body.roles.length === 0 || !body?.reason) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Check the assignment fields.');
      }
      if (body.roles.some((role) => !['learner', 'instructor', 'mentor', 'employer'].includes(role))) {
        return fail(axios, config, 403, 'FORBIDDEN', 'Only approved organization roles can be assigned.');
      }
      return response(config, 201, { organizationId: orgAssignmentMatch[1], membershipStatus: 'active', assignedRoles: body.roles.map((role) => role.toUpperCase()) });
    }
    const orgShareMatch = path.match(/^\/orgs\/([^/]+)\/members\/([1-9]\d*)\/shares(\/revoke)?$/u);
    if (method === 'post' && orgShareMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!orgAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Organization Admin access is required.');
      return response(config, 200, { membershipId: orgShareMatch[2], shareCode: body?.shareCode, shared: !orgShareMatch[3] });
    }
    if (method === 'post' && /^\/orgs\/[^/]+\/members\/me\/leave$/u.test(path)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      return response(config, 200, { membershipStatus: 'revoked' });
    }
    // The sample organization has no internal study group that needs an owner.
    if (method === 'get' && /^\/orgs\/[^/]+\/(?:members\/[^/]+\/group-successors|ownerless-groups)$/u.test(path)) {
      return authenticated ? response(config, 200, []) : fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in first.');
    }
    const orgRoleUpdateMatch = path.match(/^\/orgs\/([^/]+)\/members\/([1-9]\d*)\/roles$/u);
    if (method === 'patch' && orgRoleUpdateMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!orgAdmin || orgRoleUpdateMatch[1] !== MOCK_ORG_ADMIN_CONTEXTS[0].organizationPublicId) return fail(axios, config, 403, 'FORBIDDEN', 'Organization Admin access is required.');
      if (!Array.isArray(body?.roles) || body.roles.length === 0 || !body?.reason || body.roles.some((role) => !['learner', 'instructor', 'mentor', 'employer'].includes(role))) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Check the role change fields.');
      return response(config, 200, { membershipId: orgRoleUpdateMatch[2], roles: body.roles.map((role) => role.toUpperCase()) });
    }
    if (method === 'get' && path === '/community/charter') {
      return response(config, 200, { version: '1.0', principles: ['Respect people and challenge ideas without personal attacks.', 'Give constructive feedback.', 'Protect privacy and personal information.', 'Do not abuse, harass, threaten, or spam other members.'] });
    }
    if (method === 'get' && path === '/community/groups') {
      // Same public fields as CommunityService.listGroups; viewer and lifecycle state are not part of discovery.
      return response(config, 200, communityGroups.filter((group) => group.visibility === 'public').map((group) => ({
        publicId: group.publicId,
        name: group.name,
        topic: group.topic ?? null,
        description: group.description ?? null,
        visibility: group.visibility,
        createdAt: group.createdAt ?? null,
        memberCount: group.memberCount,
      })));
    }
    if (method === 'get' && path === '/community/groups/mine') {
      return authenticated
        ? response(config, 200, communityGroups
          .filter((group) => joinedCommunityGroupIds.has(group.publicId) && (url.searchParams.get('managed') !== '1' || ['group_owner', 'group_moderator'].includes(group.viewerRoleCode)))
          .map((group) => ({ status: 'active', organizationName: null, waitingJoinCount: 0, waitingReportCount: contentReports.filter((item) => item.groupId === group.publicId && ['open', 'under_review'].includes(item.status)).length, ...group, roleCode: group.viewerRoleCode ?? 'member', membershipStatus: 'active' })))
        : fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to view your groups.');
    }
    if (method === 'post' && path === '/community/groups') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to create a study group.');
      if (body?.charterAcknowledged !== true) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Read the Community Charter before continuing.');
      const group = { publicId: `mock-group-${nextCommunityId++}`, name: body.name, topic: body.topic, description: body.description, visibility: body.visibility, memberCount: 1, viewerRoleCode: 'group_owner' };
      communityGroups.push(group);
      communityMembers.set(group.publicId, [{ publicId: 'mock-member-owner', displayName: MOCK_USER.displayName, roleCode: 'group_owner' }, { publicId: 'mock-member-1', displayName: 'Sample Member', roleCode: 'member' }]);
      joinedCommunityGroupIds.add(group.publicId);
      communityPosts.set(group.publicId, []);
      communityComments.set(group.publicId, []);
      return response(config, 201, group);
    }
    const communityGroupMatch = path.match(/^\/community\/groups\/([^/]+)(?:\/(posts|members))?$/u);
    if (communityGroupMatch && !communityGroupMatch[2] && method === 'get') {
      return response(config, 200, communityGroups.find((group) => group.publicId === communityGroupMatch[1]) || { publicId: communityGroupMatch[1], name: 'Sample Study Group', topic: 'Learning', visibility: 'public', viewerRoleCode: joinedCommunityGroupIds.has(communityGroupMatch[1]) ? 'member' : null });
    }
    if (communityGroupMatch && communityGroupMatch[2] === 'members' && method === 'get') {
      const group = communityGroups.find((item) => item.publicId === communityGroupMatch[1]);
      return authenticated && group?.viewerRoleCode === 'group_owner'
        ? response(config, 200, (communityMembers.get(communityGroupMatch[1]) || []).filter((member) => member.roleCode !== 'group_owner'))
        : fail(axios, config, 403, 'FORBIDDEN', 'Only this group’s owner can view the management roster.');
    }
    const communityRoleMatch = path.match(/^\/community\/groups\/([^/]+)\/members\/([^/]+)\/role$/u);
    if (method === 'patch' && communityRoleMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to manage group moderators.');
      const member = (communityMembers.get(communityRoleMatch[1]) || []).find((item) => item.publicId === communityRoleMatch[2]);
      if (!member || !['member', 'group_moderator'].includes(body?.roleCode)) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Choose a valid group moderator role.');
      member.roleCode = body.roleCode;
      return response(config, 200, { publicId: member.publicId, roleCode: member.roleCode });
    }
    if (communityGroupMatch && communityGroupMatch[2] === 'posts' && method === 'get') {
      const shown = (item) => !['hidden_by_mod', 'removed_by_mod', 'deleted_by_author'].includes(item.visibilityStatus);
      const isMine = (item) => authenticated && item.authorDisplayName === MOCK_USER.displayName;
      const posts = (communityPosts.get(communityGroupMatch[1]) || []).filter(shown).map((post) => ({
        ...post,
        isMine: isMine(post),
        reactionCounts: { ...post.reactionCounts },
        viewerReaction: viewerReactionOf('post', post.id),
      }));
      const comments = (communityComments.get(communityGroupMatch[1]) || []).filter(shown).map((comment) => ({
        ...comment,
        isMine: isMine(comment),
        reactionCounts: { ...comment.reactionCounts },
        viewerReaction: viewerReactionOf('comment', comment.id),
      }));
      return response(config, 200, { group: communityGroups.find((group) => group.publicId === communityGroupMatch[1]) || { publicId: communityGroupMatch[1], name: 'Sample Study Group', topic: 'Learning', visibility: 'public' }, posts, comments });
    }
    if (communityGroupMatch && communityGroupMatch[2] === 'posts' && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to post.');
      if (body?.charterAcknowledged !== true) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Read the Community Charter before continuing.');
      const posts = communityPosts.get(communityGroupMatch[1]) || [];
      const post = { id: nextCommunityId++, groupPublicId: communityGroupMatch[1], postType: body.postType, title: body.title, body: body.body, authorDisplayName: MOCK_USER.displayName, visibilityStatus: 'visible', reactionCounts: { like: 0, helpful: 0, insightful: 0, thanks: 0 } };
      posts.unshift(post); communityPosts.set(communityGroupMatch[1], posts);
      return response(config, 201, post);
    }
    const ownContentMatch = path.match(/^\/community\/groups\/([^/]+)\/(post|comment)s\/(\d+)$/u);
    if (ownContentMatch && ['patch', 'delete'].includes(method)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to change your content.');
      const [, groupId, targetType, targetId] = ownContentMatch;
      const item = findCommunityItem(groupId, targetType, targetId);
      if (!item || item.authorDisplayName !== MOCK_USER.displayName) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Community resource not found.');
      if (contentReports.some((report) => report.targetType === targetType && report.targetId === item.id && ['open', 'under_review', 'escalated'].includes(report.status))) return fail(axios, config, 409, 'CONTENT_UNDER_REVIEW', 'This content has an open report.');
      if (method === 'delete') {
        item.visibilityStatus = 'deleted_by_author';
        return { data: null, status: 204, statusText: 'No Content', headers: {}, config };
      }
      if (body?.charterAcknowledged !== true || !String(body?.body || '').trim()) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Read the Community Charter before continuing.');
      Object.assign(item, { body: body.body, ...(targetType === 'post' ? { title: body.title } : {}), editedAt: '2026-12-27T09:00:00.000Z' });
      return response(config, 200, { id: item.id, edited: true });
    }
    const groupStatusMatch = path.match(/^\/community\/groups\/([^/]+)\/(archive|restore|ownership-offer\/decision)$/u);
    if (method === 'post' && groupStatusMatch) {
      const group = communityGroups.find((item) => item.publicId === groupStatusMatch[1]);
      if (!authenticated || group?.viewerRoleCode !== 'group_owner') return fail(axios, config, 403, 'FORBIDDEN', 'Only this group’s owner can do this.');
      if (groupStatusMatch[2] === 'archive') group.status = 'archived';
      else if (groupStatusMatch[2] === 'restore') group.status = 'active';
      else delete group.ownerOffer;
      return response(config, 200, { publicId: group.publicId, status: group.status ?? 'active' });
    }
    const groupMemberMatch = path.match(/^\/community\/groups\/([^/]+)\/(?:blocked-members|members\/([^/]+)\/(ownership|remove|block|unblock))$/u);
    if (groupMemberMatch) {
      const [, groupId, memberId, action] = groupMemberMatch;
      const group = communityGroups.find((item) => item.publicId === groupId);
      if (!authenticated || group?.viewerRoleCode !== 'group_owner') return fail(axios, config, 403, 'FORBIDDEN', 'Only the people who run this group can do this.');
      group.blocked ??= [];
      if (!action) return response(config, 200, group.blocked.map(({ publicId, displayName, reason }) => ({ publicId, displayName, reason, blockedAt: '2026-12-27T09:00:00.000Z' })));
      const roster = communityMembers.get(groupId) || [];
      if (action === 'unblock') {
        group.blocked = group.blocked.filter((item) => item.publicId !== memberId);
        return response(config, 200, { userPublicId: memberId, membershipStatus: 'removed' });
      }
      const member = roster.find((item) => item.publicId === memberId);
      if (!member) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Member not found.');
      if (action === 'ownership') {
        group.ownerOffer = { toMe: false, createdAt: '2026-12-27T09:00:00.000Z', to: { publicId: member.publicId, displayName: member.displayName } };
        return response(config, 201, { userPublicId: memberId, status: 'pending' });
      }
      if (!String(body?.reason || '').trim()) return fail(axios, config, 422, 'VALIDATION_ERROR', 'A reason is required.');
      communityMembers.set(groupId, roster.filter((item) => item !== member));
      if (action === 'block') group.blocked.push({ ...member, reason: body.reason });
      return response(config, 200, { userPublicId: memberId, membershipStatus: action === 'block' ? 'blocked' : 'removed' });
    }
    if (method === 'post' && /^\/community\/groups\/[^/]+\/join$/u.test(path)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to join a group.');
      const groupId = path.match(/^\/community\/groups\/([^/]+)\/join$/u)?.[1];
      joinedCommunityGroupIds.add(groupId);
      return response(config, 200, { membershipStatus: 'active' });
    }
    if (method === 'post' && /^\/community\/groups\/[^/]+\/posts\/\d+\/comments$/u.test(path)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to comment.');
      const [, groupId, postId] = path.match(/^\/community\/groups\/([^/]+)\/posts\/(\d+)\/comments$/u);
      const comment = { id: nextCommunityId++, groupPublicId: groupId, postId: Number(postId), parentCommentId: body?.parentCommentId ?? null, depth: body?.parentCommentId ? 2 : 1, body: body?.body, authorDisplayName: MOCK_USER.displayName, visibilityStatus: 'visible', reactionCounts: { like: 0, helpful: 0, insightful: 0, thanks: 0 } };
      const comments = communityComments.get(groupId) || [];
      comments.push(comment); communityComments.set(groupId, comments);
      return response(config, 201, comment);
    }
    if (method === 'post' && path === '/community/reports') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to report content.');
      const targetType = body?.postId ? 'post' : body?.commentId ? 'comment' : null;
      const targetId = targetType === 'post' ? Number(body.postId) : Number(body?.commentId);
      const group = communityGroups.find((item) => item.publicId === body?.groupId);
      const targetRows = targetType === 'post' ? communityPosts.get(body?.groupId) : communityComments.get(body?.groupId);
      if (!targetType || !group || !['group_owner', 'group_moderator', 'member'].includes(group.viewerRoleCode) || !targetRows?.some((item) => item.id === targetId)) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Report target not found.');
      if (!/^[a-z][a-z0-9_-]{0,63}$/u.test(String(body.reasonCategory || '')) || (body.details != null && (typeof body.details !== 'string' || body.details.length > 500))) return fail(axios, config, 422, 'VALIDATION_ERROR', 'A valid reason category and optional details are required.');
      if (contentReports.some((item) => item.groupId === body.groupId && item.targetType === targetType && item.targetId === targetId && ['open', 'under_review', 'escalated'].includes(item.status))) return fail(axios, config, 409, 'DUPLICATE_OPEN_REPORT', 'An active report already exists.');
      const report = { reportId: nextCommunityId++, groupId: body.groupId, targetType, targetId, reasonCategory: body.reasonCategory, details: body.details || null, status: 'open' };
      contentReports.push(report);
      return response(config, 201, { reportId: report.reportId, status: report.status });
    }
    const groupQueueMatch = path.match(/^\/community\/groups\/([^/]+)\/moderation-queue$/u);
    if (method === 'get' && groupQueueMatch) {
      const groupObj = communityGroups.find((item) => item.publicId === groupQueueMatch[1]);
      const isMockGroupMod = activeEmail === 'group-mod@example.test' && groupQueueMatch[1] === MOCK_GROUP_ID;
      if (!authenticated || (!isMockGroupMod && !['group_owner', 'group_moderator'].includes(groupObj?.viewerRoleCode))) return fail(axios, config, 403, 'FORBIDDEN', 'Bạn không có quyền điều phối nhóm này.');
      const params = new URLSearchParams(config.url.split('?')[1] || '');
      const limit = Math.min(Number(params.get('limit')) || 20, 100);
      const offset = Math.max(Number(params.get('offset')) || 0, 0);
      const view = url.searchParams.get('view') ?? '';
      if (view === 'deleted') {
        const deleted = [['post', communityPosts], ['comment', communityComments]].flatMap(([targetType, store]) => (store.get(groupQueueMatch[1]) || [])
          .filter((item) => item.visibilityStatus === 'deleted_by_author')
          .map((item) => ({ contentKey: `${targetType}-${item.id}`, targetType, targetId: item.id, contentTitle: item.title ?? '', contentBody: item.body, visibilityStatus: item.visibilityStatus, authorDisplayName: item.authorDisplayName, deletedAt: '2026-12-27T09:00:00.000Z' })));
        return response(config, 200, { items: deleted, pagination: { limit, offset: 0, hasMore: false } });
      }
      if (view === 'history') {
        const decided = contentReports.filter((item) => item.groupId === groupQueueMatch[1] && item.decision)
          .map(({ groupId, ...item }) => ({ ...item, groupPublicId: groupId, decidedAt: '2026-12-27T09:00:00.000Z', decidedByName: MOCK_USER.displayName, decidedByPlatform: false, authorDisplayName: MOCK_USER.displayName, visibilityStatus: findCommunityItem(groupId, item.targetType, item.targetId)?.visibilityStatus ?? 'visible', contentBody: findCommunityItem(groupId, item.targetType, item.targetId)?.body ?? '' }));
        return response(config, 200, { items: decided, pagination: { limit, offset: 0, hasMore: false } });
      }
      const allItems = contentReports.filter((item) => item.groupId === groupQueueMatch[1] && ['open', 'under_review'].includes(item.status)).map(({ reportId, groupId, targetType, targetId, reasonCategory, details, status }) => ({ reportId, groupPublicId: groupId, targetType, targetId, reasonCategory, details, status, contentBody: (targetType === 'post' ? communityPosts.get(groupId) : communityComments.get(groupId))?.find((item) => item.id === targetId)?.body || '', authorDisplayName: MOCK_USER.displayName, visibilityStatus: 'visible' }));
      const items = allItems.slice(offset, offset + limit);
      return response(config, 200, { items, pagination: { limit, offset, hasMore: offset + items.length < allItems.length } });
    }
    const claimMatch = path.match(/^\/community\/groups\/([^/]+)\/reports\/(\d+)\/claim$/u);
    if (method === 'post' && claimMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to moderate content.');
      const report = contentReports.find((item) => item.reportId === Number(claimMatch[2]) && item.groupId === claimMatch[1]);
      if (!report) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Report not found.');
      report.severity = body?.severity ?? report.severity ?? 'normal';
      report.assignedToMe = true;
      return response(config, 200, { reportId: report.reportId, severity: report.severity, assignedToMe: true });
    }
    const groupActionMatch = path.match(/^\/community\/groups\/([^/]+)\/reports\/(\d+)\/action$/u);
    const platformActionMatch = path.match(/^\/admin\/reports\/(\d+)\/action$/u);
    if (method === 'post' && (groupActionMatch || platformActionMatch)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to moderate content.');
      if (platformActionMatch) return fail(axios, config, 403, 'FORBIDDEN', 'No platform moderation role is present in this mock session.');
      const report = contentReports.find((item) => item.reportId === Number(groupActionMatch[2]) && item.groupId === groupActionMatch[1]);
      if (!report) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Report not found.');
      if (!['hide', 'remove', 'restore', 'warn', 'dismiss', 'escalate'].includes(body?.action) || !String(body?.moderatorReason || '').trim()) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Choose an action and provide a moderator reason.');
      Object.assign(report, { decision: { hide: 'hide_content', remove: 'remove_content', restore: 'restore_content', warn: 'warn_author', dismiss: 'dismiss_report', escalate: 'escalate_to_platform' }[body.action], decisionReason: body.moderatorReason });
      report.status = body.action === 'escalate' ? 'escalated' : body.action === 'dismiss' ? 'dismissed' : 'resolved';
      const rows = report.targetType === 'post' ? communityPosts.get(report.groupId) : communityComments.get(report.groupId);
      const target = rows?.find((item) => item.id === report.targetId);
      if (target && ['hide', 'remove', 'restore'].includes(body.action)) target.visibilityStatus = body.action === 'hide' ? 'hidden_by_mod' : body.action === 'remove' ? 'removed_by_mod' : 'visible';
      return response(config, 200, { reportId: report.reportId, status: report.status, action: body.action, ...(target ? { visibilityStatus: target.visibilityStatus } : {}) });
    }
    if (method === 'get' && path === '/admin/moderation-queue') {
      const activeRoles = activeUserRecord()?.platformRoles || [];
      if (!authenticated || !activeRoles.includes('platform_moderator')) {
        return fail(axios, config, 403, 'FORBIDDEN', 'Bạn không có quyền truy cập hàng đợi kiểm duyệt nền tảng.');
      }
      return response(config, 200, { items: [], pagination: { limit: 20, offset: 0, hasMore: false } });
    }
    const communityReactionMatch = path.match(/^\/community\/groups\/([^/]+)\/items\/(post|comment)\/(\d+)\/reaction$/u);
    if (communityReactionMatch && method === 'put') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to react.');
      if (body?.charterAcknowledged !== true) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Read the Community Charter before continuing.');
      const reactionType = String(body?.reactionType || '').toLowerCase();
      if (!VALID_MOCK_REACTIONS.has(reactionType)) return fail(axios, config, 422, 'INVALID_REACTION_TYPE', 'Choose a supported positive reaction.');
      const [, groupId, targetType, targetId] = communityReactionMatch;
      const item = findCommunityItem(groupId, targetType, targetId);
      if (!item) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Community resource not found.');
      const key = `${targetType}:${targetId}`;
      const byUser = communityReactions.get(key) || new Map();
      const prev = byUser.get(activeEmail) ?? null;
      if (prev && prev !== reactionType) {
        item.reactionCounts[prev] = Math.max(0, (item.reactionCounts[prev] ?? 0) - 1);
      }
      if (prev !== reactionType) {
        item.reactionCounts[reactionType] = (item.reactionCounts[reactionType] ?? 0) + 1;
      }
      byUser.set(activeEmail, reactionType);
      communityReactions.set(key, byUser);
      return response(config, 200, { targetType, targetId: Number(targetId), reactionType });
    }
    if (communityReactionMatch && method === 'delete') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Sign in to react.');
      if (body?.charterAcknowledged !== true) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Read the Community Charter before continuing.');
      const [, groupId, targetType, targetId] = communityReactionMatch;
      const item = findCommunityItem(groupId, targetType, targetId);
      if (!item) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Community resource not found.');
      const key = `${targetType}:${targetId}`;
      const byUser = communityReactions.get(key);
      const prev = byUser?.get(activeEmail) ?? null;
      if (prev) {
        item.reactionCounts[prev] = Math.max(0, (item.reactionCounts[prev] ?? 0) - 1);
        byUser.delete(activeEmail);
      }
      return { data: null, status: 204, statusText: 'No Content', headers: {}, config };
    }
    if ((path === '/growth/pulses' || /^\/orgs\/[^/]+\/pulses$/u.test(path)) && ['get', 'post'].includes(method)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const organizationMatch = path.match(/^\/orgs\/([^/]+)\/pulses$/u);
      const organizationPublicId = organizationMatch ? decodeURIComponent(organizationMatch[1]) : null;
      if (organizationPublicId && !contextsForActiveUser().some((context) => context.organizationPublicId === organizationPublicId)) {
        return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Organization resource not found.');
      }
      const scopeKey = organizationPublicId || 'personal';
      const pulseRows = pulseRowsByScope.get(scopeKey) || [];
      if (method === 'get') return response(config, 200, { items: [...pulseRows] });
      const item = { id: `mock-pulse-${scopeKey}-${pulseRows.length + 1}`, ...body, submittedAt: new Date().toISOString() };
      pulseRows.unshift(item);
      pulseRowsByScope.set(scopeKey, pulseRows);
      return response(config, 201, item);
    }
    if (method === 'post' && /^\/orgs\/[^/]+\/feedback$/u.test(path)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!body?.disclosureConfirmed || body?.audienceScope !== 'anonymous_mode' || !body?.targetRecipientId || !body?.topic?.trim() || !body?.body?.trim()) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Confirm the disclosure and complete the required fields.');
      const item = { caseRef: `mock-case-${feedbackCases.length + 1}`, status: 'received', topic: body.topic.trim(), body: body.body, displayPeriodBucket: new Date().toISOString().slice(0, 7), audienceScope: 'anonymous_mode', senderKey: MOCK_USER.publicId, organizationPublicId: decodeURIComponent(path.split('/')[2]), history: [{ fromStatus: null, toStatus: 'received', actorRole: 'learner', reason: null, displayPeriodBucket: new Date().toISOString().slice(0, 7) }], responses: [] };
      feedbackCases.unshift(item);
      return response(config, 201, { caseRef: item.caseRef, status: item.status });
    }
    if (path === '/me/feedback-cases' && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      return response(config, 200, feedbackCases.filter((item) => item.senderKey === MOCK_USER.publicId).map(({ senderKey, organizationPublicId, ...item }) => ({ ...item, submittedAt: `${item.displayPeriodBucket}-15T12:00:00.000Z` })));
    }
    if (/^\/me\/feedback-cases\/[^/]+\/verify-rate$/u.test(path) && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const item = feedbackCases.find((entry) => entry.caseRef === decodeURIComponent(path.split('/').at(-2)) && entry.senderKey === MOCK_USER.publicId);
      if (!item) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Feedback case not found.');
      if (body?.action === 'verify' && item.status !== 'responded') return fail(axios, config, 409, 'INVALID_STATE_TRANSITION', 'Only a responded case can be verified.');
      if (body?.action === 'close' && (!['received', 'classified', 'assigned', 'in_progress', 'responded'].includes(item.status) || !String(body.reason || '').trim())) return fail(axios, config, 422, 'VALIDATION_ERROR', 'A reason is required to close this case.');
      if (body?.action === 'reopen' && (item.status !== 'responded' || !String(body.message || '').trim())) return fail(axios, config, 409, 'INVALID_STATE_TRANSITION', 'Only an answered case can be continued, with a message.');
      if (!['verify', 'close', 'reopen'].includes(body?.action)) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Choose a supported case action.');
      const previousStatus = item.status;
      if (body.action === 'reopen') item.responses.push({ responderType: 'sender_masked', body: String(body.message), createdAt: new Date().toISOString() });
      item.status = { verify: 'verified', close: 'closed', reopen: 'in_progress' }[body.action]; item.withdrawn = body.action === 'close' && ['received', 'classified'].includes(previousStatus); item.rating = body?.rating ?? null;
      item.history.push({ fromStatus: previousStatus, toStatus: item.status, actorRole: 'learner', reason: body?.reason || null, displayPeriodBucket: new Date().toISOString().slice(0, 7) });
      return response(config, 200, { caseRef: item.caseRef, status: item.status, ...(body.action === 'verify' ? { rating: item.rating } : {}) });
    }
    if (/^\/orgs\/[^/]+\/support-cases$/u.test(path) && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const orgId = decodeURIComponent(path.split('/')[2]);
      const activeContexts = contextsForActiveUser();
      const context = activeContexts.find((entry) => entry.organizationPublicId === orgId);
      if (!context) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Organization resource not found.');
      if (!context.roles.some((role) => ['INSTRUCTOR', 'MENTOR', 'ORG_ADMIN', 'instructor', 'mentor', 'org_admin'].includes(role))) return fail(axios, config, 403, 'FORBIDDEN', 'A handler role is required.');
      const limit = Number(url.searchParams.get('limit') || 25);
      const rows = feedbackCases.filter((item) => item.organizationPublicId === orgId).map(({ senderKey, organizationPublicId, history, responses, ...item }) => item).slice(0, limit);
      return response(config, 200, rows, { pagination: { nextCursor: null, hasMore: false, limit } });
    }
    if (/^\/orgs\/[^/]+\/support-cases\/[^/]+$/u.test(path) && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const [, orgId, caseRef] = path.match(/^\/orgs\/([^/]+)\/support-cases\/([^/]+)$/u);
      const activeContexts = contextsForActiveUser();
      const context = activeContexts.find((entry) => entry.organizationPublicId === decodeURIComponent(orgId));
      if (!context?.roles.some((role) => ['INSTRUCTOR', 'MENTOR', 'ORG_ADMIN', 'instructor', 'mentor', 'org_admin'].includes(role))) return fail(axios, config, 403, 'FORBIDDEN', 'A handler role is required.');
      const item = feedbackCases.find((entry) => entry.caseRef === decodeURIComponent(caseRef) && entry.organizationPublicId === decodeURIComponent(orgId));
      if (!item) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Support case not found.');
      const { senderKey, organizationPublicId, ...safeItem } = item;
      return response(config, 200, safeItem);
    }
    if (/^\/orgs\/[^/]+\/support-cases\/[^/]+\/assign$/u.test(path) && method === 'patch') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const [, orgId, caseRef] = path.match(/^\/orgs\/([^/]+)\/support-cases\/([^/]+)\/assign$/u).map(decodeURIComponent);
      const context = contextsForActiveUser().find((entry) => entry.organizationPublicId === orgId);
      if (!context?.roles.some((role) => String(role).toLowerCase() === 'org_admin')) return fail(axios, config, 403, 'FORBIDDEN', 'Only an Organization Admin can assign a case.');
      const item = feedbackCases.find((entry) => entry.caseRef === caseRef && entry.organizationPublicId === orgId);
      if (!item) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Support case not found.');
      const priorStatus = item.status;
      if (['received', 'classified'].includes(priorStatus)) item.status = 'assigned';
      item.assignedHandlerPublicId = body?.assigneePublicId;
      item.history.push({ fromStatus: priorStatus, toStatus: item.status, actorRole: 'org_admin', reason: body?.reason || null, displayPeriodBucket: new Date().toISOString().slice(0, 7) });
      return response(config, 200, { caseRef: item.caseRef, status: item.status, assignedHandlerPublicId: item.assignedHandlerPublicId, assignedHandlerDisplayName: null });
    }
    if (/^\/orgs\/[^/]+\/support-cases\/[^/]+\/(transition|responses)$/u.test(path) && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const [, orgId, caseRef, action] = path.match(/^\/orgs\/([^/]+)\/support-cases\/([^/]+)\/(transition|responses)$/u);
      const activeContexts = contextsForActiveUser();
      const context = activeContexts.find((entry) => entry.organizationPublicId === decodeURIComponent(orgId));
      if (!context?.roles.some((role) => ['INSTRUCTOR', 'MENTOR', 'ORG_ADMIN', 'instructor', 'mentor', 'org_admin'].includes(role))) return fail(axios, config, 403, 'FORBIDDEN', 'A handler role is required.');
      const item = feedbackCases.find((entry) => entry.caseRef === decodeURIComponent(caseRef) && entry.organizationPublicId === decodeURIComponent(orgId));
      if (!item) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Support case not found.');
      const nextStatus = action === 'responses' ? 'responded' : body?.nextStatus;
      if (['rejected', 'closed'].includes(nextStatus) && !String(body?.reason || '').trim()) return fail(axios, config, 422, 'VALIDATION_ERROR', 'A reason is required.');
      const priorStatus = item.status;
      item.status = nextStatus;
      if (action === 'responses') item.responses.push({ responderType: 'handler', body: String(body?.body || ''), displayPeriodBucket: new Date().toISOString().slice(0, 7) });
      item.history.push({ fromStatus: priorStatus, toStatus: nextStatus, actorRole: 'instructor', reason: body?.reason || null, displayPeriodBucket: new Date().toISOString().slice(0, 7) });
      return response(config, action === 'responses' ? 201 : 200, { caseRef: item.caseRef, status: item.status });
    }
    if (/^\/admin\/support\/cases\/[^/]+\/exceptional-access$/u.test(path) && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      return fail(axios, config, 403, 'FORBIDDEN', 'Only an active Platform Admin can access exceptional support controls.');
    }
    if (path === '/admin/support/identity-requests' && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      return fail(axios, config, 403, 'FORBIDDEN', 'Only an active Platform Admin can see identity access requests.');
    }
    if (path === '/me/learning-cohorts' && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      return response(config, 200, []);
    }

    // Education Intelligence mock routes (development sample data only)
    const eduReportsMatch = /^\/orgs\/([^/]+)\/education\/reports$/.exec(path);
    if (method === 'get' && eduReportsMatch) {
      return response(config, 200, mockEducationReport(decodeURIComponent(eduReportsMatch[1]), url.searchParams));
    }
    const eduTopicsMatch = /^\/orgs\/([^/]+)\/education\/topics$/.exec(path);
    if (method === 'get' && eduTopicsMatch) {
      const topicParams = new URLSearchParams(url.searchParams);
      topicParams.set('reportCode', 'COHORT_FEEDBACK_TOPICS');
      return response(config, 200, mockEducationReport(decodeURIComponent(eduTopicsMatch[1]), topicParams));
    }
    const eduSnapshotsMatch = /^\/orgs\/([^/]+)\/education\/snapshots$/.exec(path);
    if (method === 'post' && eduSnapshotsMatch) {
      const orgId = decodeURIComponent(eduSnapshotsMatch[1]);
      const id = String(mockSnapshots.length + 1);
      const snap = {
        id,
        organizationId: orgId,
        programId: body?.programId ? String(body.programId) : null,
        cohortId: body?.cohortId ? String(body.cohortId) : null,
        reportCatalogueCode: body?.reportCode || 'COHORT_PULSE_CONFIDENCE',
        periodBucketKey: body?.periodBucket || '2026-11',
        correctionVersion: Number(body?.correctionVersion || 1),
        suppressionState: 'visible',
        distinctContributorsCount: 14,
        metricsPayload: { meanConfidence: 3.9, responseCount: 14 },
        status: 'AVAILABLE',
      };
      mockSnapshots.push(snap);
      return response(config, 201, snap);
    }
    if (method === 'get' && /^\/orgs\/[^/]+\/education\/snapshots$/.test(path)) {
      return response(config, 200, mockSnapshots.map((snap) => ({
        id: String(snap.id), cohortId: snap.cohortId ? String(snap.cohortId) : null, cohortName: null, reportCode: snap.reportCode, periodBucket: snap.periodBucket,
        savedAt: null, contributors: snap.metricsPayload?.responseCount ?? 10, metrics: snap.metricsPayload ?? null,
      })));
    }
    if (method === 'get' && /^\/orgs\/[^/]+\/education\/report-cohorts$/.test(path)) {
      return response(config, 200, []);
    }
    const proposalActionMatch = /^\/orgs\/[^/]+\/improvement-proposals\/([^/]+)\/(progress|owner)$/.exec(path);
    if (method === 'post' && proposalActionMatch) {
      const found = mockProposals.find((p) => p.id === decodeURIComponent(proposalActionMatch[1]));
      if (!found) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found.');
      if (proposalActionMatch[2] === 'owner') found.ownerUserId = String(body?.ownerUserId ?? '');
      found.updatedAt = new Date().toISOString();
      return response(config, 200, found);
    }
    const proposalsListMatch = /^\/orgs\/([^/]+)\/improvement-proposals$/.exec(path);
    if (method === 'get' && proposalsListMatch && activeEmail === 'employer@example.test') {
      return fail(axios, config, 403, 'FORBIDDEN', 'Employer role has no access to improvement proposals');
    }
    if (method === 'get' && proposalsListMatch) {
      const status = url.searchParams.get('status');
      const items = status ? mockProposals.filter((p) => p.status === status) : mockProposals;
      return response(config, 200, items);
    }
    if (method === 'post' && proposalsListMatch) {
      const orgId = decodeURIComponent(proposalsListMatch[1]);
      if (String(body?.aggregateSnapshotId || body?.snapshotId || '') === '999') {
        return fail(axios, config, 422, 'SUPPRESSED_COHORT_CANNOT_LINK', 'Cannot link proposal to a suppressed snapshot.');
      }
      const id = String(mockProposals.length + 1);
      const nowIso = new Date().toISOString();
      const created = {
        id,
        organizationId: orgId,
        cohortId: body?.cohortId ? String(body.cohortId) : null,
        aggregateSnapshotId: body?.aggregateSnapshotId || body?.snapshotId ? String(body.aggregateSnapshotId || body.snapshotId) : null,
        ownerUserId: body?.ownerUserId ? String(body.ownerUserId) : null,
        title: String(body?.title || ''),
        problemSummary: String(body?.problemSummary || ''),
        evidenceSummary: String(body?.evidenceSummary || ''),
        status: 'draft',
        decisionReason: null,
        implementationNote: null,
        outcomeSummary: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      mockProposals.push(created);
      return response(config, 201, created);
    }
    const proposalItemMatch = /^\/orgs\/([^/]+)\/improvement-proposals\/([^/]+)$/.exec(path);
    if (method === 'get' && proposalItemMatch) {
      const found = mockProposals.find((p) => p.id === decodeURIComponent(proposalItemMatch[2]));
      return found
        ? response(config, 200, found)
        : fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found.');
    }
    if (method === 'patch' && proposalItemMatch) {
      const found = mockProposals.find((p) => p.id === decodeURIComponent(proposalItemMatch[2]));
      if (!found) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Improvement proposal not found.');
      if (body?.status) found.status = body.status;
      if (body?.ownerUserId !== undefined) found.ownerUserId = body.ownerUserId ? String(body.ownerUserId) : null;
      if (body?.decisionReason !== undefined) found.decisionReason = body.decisionReason;
      if (body?.implementationNote !== undefined) found.implementationNote = body.implementationNote;
      if (body?.outcomeSummary !== undefined) found.outcomeSummary = body.outcomeSummary;
      found.updatedAt = new Date().toISOString();
      return response(config, 200, found);
    }
    const yswdListMatch = /^\/orgs\/([^/]+)\/you-said-we-did$/.exec(path);
    if (method === 'get' && yswdListMatch) {
      const status = url.searchParams.get('status');
      const items = status ? mockYswdItems.filter((item) => item.status === status) : mockYswdItems;
      return response(config, 200, items);
    }
    if (method === 'post' && yswdListMatch) {
      const orgId = decodeURIComponent(yswdListMatch[1]);
      const id = String(mockYswdItems.length + 1);
      const nowIso = new Date().toISOString();
      const created = {
        id,
        organizationId: orgId,
        cohortId: body?.cohortId ? String(body.cohortId) : null,
        improvementProposalId: body?.improvementProposalId ? String(body.improvementProposalId) : null,
        summaryHeadline: String(body?.summaryHeadline || ''),
        status: body?.status || 'received',
        actionOrReason: body?.actionOrReason || null,
        publishedAt: nowIso,
        updatedAt: nowIso,
      };
      mockYswdItems.push(created);
      return response(config, 201, created);
    }
    const yswdItemMatch = /^\/orgs\/([^/]+)\/you-said-we-did\/([^/]+)$/.exec(path);
    if (method === 'patch' && yswdItemMatch) {
      const found = mockYswdItems.find((item) => item.id === decodeURIComponent(yswdItemMatch[2]));
      if (!found) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'You Said-We Did item not found.');
      if (body?.summaryHeadline !== undefined) found.summaryHeadline = String(body.summaryHeadline);
      if (body?.status !== undefined) found.status = body.status;
      if (body?.actionOrReason !== undefined) found.actionOrReason = body.actionOrReason;
      if (body?.cohortId !== undefined) found.cohortId = body.cohortId ? String(body.cohortId) : null;
      if (body?.improvementProposalId !== undefined) {
        found.improvementProposalId = body.improvementProposalId ? String(body.improvementProposalId) : null;
      }
      found.updatedAt = new Date().toISOString();
      return response(config, 200, found);
    }

    if (method === 'get' && (path === '/market/taxonomy' || path === '/market/taxonomy/admin')) {
      if (path.endsWith('/admin')) {
        if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
        if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      }
      const { proposals, ...catalog } = taxonomy;
      return response(config, 200, catalog);
    }
    if (path.startsWith('/admin/market/taxonomy/proposals')) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const proposalPath = path.replace(/^\/admin\/market\/taxonomy\/proposals/u, '') || '/';
      if (method === 'get' && proposalPath === '/') {
        const decided = (config.params?.view ?? url.searchParams.get('view')) === 'decided';
        return response(config, 200, taxonomy.proposals.filter((item) => (item.status !== 'pending_human_review') === decided));
      }
      if (method === 'post' && proposalPath === '/ai-suggest') {
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || !Array.isArray(body.terms)) {
          return fail(axios, config, 422, 'VALIDATION_ERROR', 'Provide only a terms array with 1 to 50 unique entries.');
        }
        const rawTerms = body.terms;
        if (rawTerms.length < 1 || rawTerms.length > 50 || rawTerms.some((term) => typeof term !== 'string' || term.trim().length < 1 || term.trim().length > 120)) {
          return fail(axios, config, 422, 'VALIDATION_ERROR', 'Each term must be a non-empty string up to 120 characters (1 to 50 terms).');
        }
        const normalizedTerms = rawTerms.map((term) => term.trim());
        if (new Set(normalizedTerms).size !== normalizedTerms.length) {
          return fail(axios, config, 422, 'VALIDATION_ERROR', 'Terms must be unique.');
        }
        const jsSkill = taxonomy.skills.find((item) => item.id === '1' && item.status === 'active');
        const fixtures = new Map([
          ['js', jsSkill ? {
            suggestedAction: 'MAP_ALIAS',
            targetCanonicalId: 1,
            proposedName: null,
            itDomain: 'SE',
            confidenceTier: 'HIGH',
            rationale: 'Deterministic mock fixture matches existing canonical skill JavaScript.',
          } : null],
          ['mlops engineer', {
            suggestedAction: 'NEW_CANONICAL_IT',
            targetCanonicalId: null,
            proposedName: 'MLOps Engineer',
            itDomain: 'AI_DATA',
            confidenceTier: 'MEDIUM',
            rationale: 'Deterministic mock fixture classifies term as a candidate IT term for human review.',
          }],
          ['barista', {
            suggestedAction: 'OUT_OF_IT_SCOPE',
            targetCanonicalId: null,
            proposedName: null,
            itDomain: 'NON_IT',
            confidenceTier: 'HIGH',
            rationale: 'Deterministic mock fixture marks this term outside V1 IT scope.',
          }],
        ]);
        const suggestions = [];
        for (const term of normalizedTerms) {
          const match = fixtures.get(term.toLowerCase());
          if (!match) {
            return response(config, 200, {
              status: 'MANUAL_REVIEW_REQUIRED',
              reason: 'NO_DETERMINISTIC_FIXTURE',
              terms: normalizedTerms,
              suggestions: [],
            }, { meta: { ai: { mode: 'mock_deterministic', provider: 'mock_deterministic', model: 'taxonomy-suggest-v1', fallbackReason: 'NO_DETERMINISTIC_FIXTURE' } } });
          }
          suggestions.push({ rawTerm: term, ...match });
        }
        return response(config, 200, {
          status: 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW',
          requestId: 'mock-request',
          adapterMode: 'mock_deterministic',
          suggestions,
        }, { meta: { ai: { mode: 'mock_deterministic', provider: 'mock_deterministic', model: 'taxonomy-suggest-v1' } } });
      }
      if (method === 'post' && proposalPath === '/') return proposeTaxonomyChange(config, body);
      if (method === 'post' && /^\/[^/]+\/(review|withdraw)$/u.test(proposalPath)) {
        const [, id, action] = proposalPath.match(/^\/([^/]+)\/(review|withdraw)$/u);
        const item = taxonomy.proposals.find((entry) => entry.id === id);
        if (!item || item.status !== 'pending_human_review') return fail(axios, config, 409, 'TAXONOMY_PROPOSAL_ALREADY_REVIEWED', 'Proposal is no longer pending.');
        if (action === 'withdraw') {
          if (!item.isOwn) return fail(axios, config, 403, 'FORBIDDEN', 'Only the person who sent a proposal can withdraw it.');
          item.status = 'withdrawn';
          return response(config, 200, item);
        }
        if (item.isOwn) return fail(axios, config, 403, 'RECUSAL_REQUIRED', 'A proposal must be reviewed by a different Platform Admin.');
        if (!['approve', 'reject'].includes(body?.decision) || body.decision === 'reject' && !body.reviewNote) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Check the taxonomy review fields.');
        item.status = body.decision === 'approve' ? 'approved' : 'rejected';
        item.reviewNote = body.reviewNote ?? null;
        if (item.status === 'approved') applyTaxonomyChange(item);
        return response(config, 200, item);
      }
    }
    if (method === 'get' && path === '/market/jobs') {
      const q = String(config.params?.q ?? url.searchParams.get('q') ?? '').toLowerCase();
      const filter = config.params || Object.fromEntries(url.searchParams);
      const effectiveDataset = filter.datasetType || 'real';
      if (!['real', 'synthetic', 'all'].includes(effectiveDataset)) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Invalid datasetType');
      }
      return response(config, 200, jobs.filter((item) => (!q || `${item.title} ${item.companyName}`.toLowerCase().includes(q)) && (!filter.itDomain || item.itDomain === filter.itDomain) && (!filter.roleId || item.canonicalRole.id === String(filter.roleId)) && (!filter.skillId || (item.skillIds ?? []).includes(String(filter.skillId))) && (!filter.careerLevel || item.careerLevel === filter.careerLevel) && (!filter.geography || item.geography === filter.geography) && (effectiveDataset === 'all' || item.sourceKind === effectiveDataset) && (!filter.freshness || item.freshnessStatus === filter.freshness)), { pagination: { mode: 'cursor', limit: Number(filter.limit) || 20, hasNext: false, nextCursor: null } });
    }
    if (method === 'get' && path === '/market/reports') {
      const filter = config.params || Object.fromEntries(url.searchParams);
      const effectiveDataset = filter.datasetType || 'real';
      if (!['real', 'synthetic', 'all'].includes(effectiveDataset)) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Invalid datasetType');
      }
      const mockReports = [{ publicId: 'b211c6fd-49ac-443b-8374-e6298c188e7f', role: 'Software Engineer', geography: 'vn_eligible_remote', period: { start: '2026-11-01', end: '2026-11-30' }, sampleSize: 1, freshnessUnknownCount: 1, provenanceSummary: 'Synthetic fixture only; not a hiring or total-market measure.', metrics: { topMetrics: [{ label: 'Sample postings', count: 1, ratioPct: '100.0' }] }, generatedAt: '2026-12-01T00:00:00.000Z', provenance: { sourceNames: ['LearnLoop synthetic fixture'], realCount: 0, syntheticCount: 1, unknownFreshnessCount: 1 } }];
      const filteredReports = mockReports.filter((item) => (
        effectiveDataset === 'all'
        || (effectiveDataset === 'real' && item.provenance.realCount > 0 && item.provenance.syntheticCount === 0)
        || (effectiveDataset === 'synthetic' && item.provenance.syntheticCount > 0)
      ));
      return response(config, 200, filteredReports, { pagination: { mode: 'offset', limit: Number(filter.limit) || 10, offset: 0, total: filteredReports.length } });
    }
    if (method === 'post' && /^\/market\/reports\/[^/]+\/interpret$/u.test(path)) return response(config, 200, { publicId: path.split('/')[3], interpretation: { status: 'available', mode: 'mock_deterministic', summaryParagraphs: ['This report is a mock snapshot for the observed sample.', 'Synthetic/demo data is included. Job postings do not equal hiring or total market employment.'], keyHighlights: ['Sample postings: 1 (100.0%).'], provenanceReminders: ['0 real and 1 synthetic records are represented; 1 records have unknown freshness.'], citedNumbers: [0, 1, 100], containsSyntheticWarning: true, containsHiringDisclaimer: true } }, { meta: { ai: { mode: 'mock_deterministic', provider: 'mock_deterministic', model: 'market-summary-v1' } } });
    if (path === '/me/market/watchlists' || path.startsWith('/me/market/watchlists/')) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (path === '/me/market/watchlists' && method === 'get') return response(config, 200, watchlists.map(({ items, ...item }) => item));
      if (path === '/me/market/watchlists' && method === 'post') {
        const name = String(body?.name || '').trim(); if (!name || name.length > 120) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Enter a watchlist name.');
        if (watchlists.some((item) => item.name === name)) return fail(axios, config, 409, 'TAXONOMY_CONFLICT', 'A watchlist with this name already exists.');
        const item = { id: String(Date.now()), name, items: [] }; watchlists.push(item); const { items, ...dto } = item; return response(config, 201, dto);
      }
      const pathParts = path.split('/');
      const watchlistId = pathParts[4]; const itemRoute = pathParts[5]; const itemId = pathParts[6];
      const list = watchlists.find((item) => item.id === watchlistId);
      if (!list) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Watchlist was not found.');
      if (method === 'get') return response(config, 200, list);
      if (method === 'patch' && !itemRoute) { const name = String(body?.name || '').trim(); if (!name || name.length > 120) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Enter a watchlist name.'); list.name = name; return response(config, 200, { id: list.id, name: list.name }); }
      if (method === 'delete' && !itemRoute) { watchlists.splice(watchlists.indexOf(list), 1); return response(config, 200, { id: watchlistId, deleted: true }); }
      if (method === 'post' && itemRoute === 'items') {
        const keys = ['canonicalRoleId', 'canonicalSkillId', 'jobPostingId'].filter((key) => body?.[key] != null);
        if (keys.length !== 1) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Choose one market item.');
        if (list.items.some((item) => item[keys[0]] === String(body[keys[0]]))) return fail(axios, config, 409, 'WATCHLIST_ITEM_EXISTS', 'This item is already in the watchlist.');
        const item = { id: String(Date.now()), canonicalRoleId: body.canonicalRoleId ?? null, canonicalSkillId: body.canonicalSkillId ?? null, jobPostingId: body.jobPostingId ?? null }; list.items.push(item); return response(config, 201, item);
      }
      if (method === 'delete' && itemRoute === 'items') { const index = list.items.findIndex((item) => item.id === itemId); if (index < 0) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Watchlist item was not found.'); list.items.splice(index, 1); return response(config, 200, { id: itemId, deleted: true }); }
    }

    if (path === '/admin/market/import-batches' || path.startsWith('/admin/market/import-batches/')) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      const key = String(headerValue(config.headers, 'Idempotency-Key') ?? '');
      if (!/^[\x21-\x7e]{1,128}$/.test(key)) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Import idempotency key is invalid.');
      }

      if (path === '/admin/market/import-batches' && method === 'post') {
        const sourceId = String(body?.sourceId ?? '');
        const originalFilename = String(body?.originalFilename ?? '').trim().replaceAll('\\', '/').split('/').at(-1);
        const source = marketSources.find((item) => item.id === sourceId);
        if (!source) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Market data source not found.');
        if (source.status !== 'verified_active') return fail(axios, config, 409, 'DATA_SOURCE_NOT_IMPORTABLE', 'Market data source is not verified and active.');
        const existing = importBatches.find((item) => item.idempotencyKey === key);
        if (existing) {
          if (existing.dataSourceId !== sourceId || existing.originalFilename !== originalFilename) {
            return fail(axios, config, 409, 'IDEMPOTENCY_CONFLICT', 'The idempotency key is already bound to a different request.');
          }
          return response(config, 200, { id: existing.id, status: existing.status });
        }
        const batch = {
          id: String(nextImportBatchId++),
          dataSourceId: sourceId,
          uploadedByUserId: MOCK_USER.publicId,
          idempotencyKey: key,
          originalFilename,
          status: 'created',
          payloadFingerprint: null,
        };
        importBatches.push(batch);
        importBatchRows.set(batch.id, []);
        return response(config, 201, { id: batch.id, status: batch.status });
      }

      const match = /^\/admin\/market\/import-batches\/([^/]+)\/(preview|confirm|cancel)$/u.exec(path);
      if (match && method === 'post') {
        const [, batchId, action] = match;
        const batch = importBatches.find((item) => item.id === batchId);
        if (!batch) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Import batch not found.');
        if (batch.idempotencyKey !== key) return fail(axios, config, 409, 'IDEMPOTENCY_CONFLICT', 'The idempotency key is already bound to a different request.');

        if (action === 'preview') {
          const source = marketSources.find((item) => item.id === batch.dataSourceId);
          if (!source || source.status !== 'verified_active') return fail(axios, config, 409, 'DATA_SOURCE_NOT_IMPORTABLE', 'Market data source is not verified and active.');
          const formData = config.data;
          const uploadedFile = formData && typeof formData.get === 'function' ? formData.get('file') : null;
          if (!uploadedFile || typeof uploadedFile.text !== 'function') {
            return fail(axios, config, 422, 'CSV_MAPPING_INVALID', 'Multipart request must contain one CSV file named file.');
          }
          if (uploadedFile.size > 5 * 1024 * 1024) return fail(axios, config, 413, 'CSV_FILE_TOO_LARGE', 'CSV file exceeds the 5 MB limit.');
          const csvText = await uploadedFile.text();
          const parsed = parseMockCsv(csvText);
          if (parsed.error) return fail(axios, config, parsed.error.status || 422, parsed.error.code, parsed.error.message);

          const mappingRaw = formData.get('mapping');
          if (mappingRaw === null || mappingRaw === undefined || mappingRaw === '') {
            if (batch.status !== 'created') return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Import batch not found.');
            return response(config, 200, {
              batchId: batch.id,
              status: batch.status,
              headers: parsed.headers,
              sampleRows: parsed.rows.slice(0, 10),
              totalRows: parsed.rows.length,
              requiresMapping: true,
              replayed: false,
            });
          }

          let mapping;
          try { mapping = JSON.parse(String(mappingRaw)); } catch {
            return fail(axios, config, 422, 'CSV_MAPPING_INVALID', 'CSV mapping must be valid JSON.');
          }
          const aliasMap = { ingested_at: 'collected_at', posted_at: 'source_published_at', provenance_url: 'external_ref' };
          const allowed = new Set(['title', 'role', 'level', 'location', 'skills_raw', 'collected_at', 'source_published_at', 'external_ref', 'description']);
          const normalized = {};
          const used = new Set();
          if (!mapping || typeof mapping !== 'object' || Object.keys(mapping).length !== parsed.headers.length) {
            return fail(axios, config, 422, 'CSV_MAPPING_INVALID', 'Every CSV header must have exactly one explicit mapping.');
          }
          for (const header of parsed.headers) {
            const target = aliasMap[mapping[header]] ?? mapping[header];
            if (target === '__skip__') continue;
            if (!allowed.has(target) || used.has(target)) return fail(axios, config, 422, 'CSV_MAPPING_INVALID', 'CSV mapping target is invalid or duplicated.');
            normalized[header] = target;
            used.add(target);
          }

          const fingerprint = JSON.stringify({ sourceId: batch.dataSourceId, csvText, mapping: normalized });
          if (batch.payloadFingerprint && batch.payloadFingerprint !== fingerprint) {
            return fail(axios, config, 409, 'IDEMPOTENCY_CONFLICT', 'The idempotency key is already bound to a different request.');
          }
          const replayed = batch.payloadFingerprint === fingerprint;
          if (!replayed && batch.status !== 'created') {
            return fail(axios, config, 409, 'IDEMPOTENCY_CONFLICT', 'The idempotency key is already bound to a different request.');
          }
          if (!replayed) {
            const firstPass = parsed.rows.map((cells, idx) => {
              const mapped = {};
              parsed.headers.forEach((header, colIdx) => { mapped[normalized[header]] = cells[colIdx]; });
              const errs = [];
              if (!String(mapped.title ?? '').trim()) errs.push({ code: 'REQUIRED_FIELD', field: 'title', message: 'Title is required' });
              const canonicalUrl = canonicalizeMockUrl(mapped.external_ref);
              if (!canonicalUrl) errs.push({ code: 'STABLE_IDENTIFIER_REQUIRED', field: 'external_ref', message: 'A valid HTTP or HTTPS source URL is required as a stable identifier' });
              if (mapped.collected_at && !parseMockImportTimestamp(mapped.collected_at)) errs.push({ code: 'INVALID_TIMESTAMP', field: 'collected_at', message: 'Collected timestamp is invalid' });
              if (mapped.source_published_at && !parseMockImportTimestamp(mapped.source_published_at)) errs.push({ code: 'INVALID_TIMESTAMP', field: 'source_published_at', message: 'Published timestamp is invalid' });
              const contentSig = JSON.stringify({
                title: String(mapped.title ?? '').trim(),
                role: String(mapped.role ?? '').trim(),
                level: String(mapped.level ?? '').trim(),
                location: String(mapped.location ?? '').trim(),
                skills_raw: String(mapped.skills_raw ?? '').trim(),
                collected_at: String(mapped.collected_at ?? '').trim(),
                source_published_at: String(mapped.source_published_at ?? '').trim(),
                description: String(mapped.description ?? '').trim(),
              });
              return { rowNumber: idx + 1, raw: cells, mapped, canonicalUrl, contentSig, status: errs.length ? 'invalid' : 'new_eligible', errors: errs };
            });

            const groups = new Map();
            firstPass.forEach((item, idx) => {
              if (item.status === 'invalid') return;
              const arr = groups.get(item.canonicalUrl) || [];
              arr.push(idx);
              groups.set(item.canonicalUrl, arr);
            });
            for (const idxs of groups.values()) {
              if (idxs.length < 2) continue;
              const sigs = new Set(idxs.map((i) => firstPass[i].contentSig));
              if (sigs.size > 1) {
                idxs.forEach((i) => {
                  firstPass[i].status = 'duplicate_conflict';
                  firstPass[i].errors.push({ code: 'DUPLICATE_CONFLICT', field: 'external_ref', message: 'Rows with the same source URL contain conflicting content' });
                });
              } else {
                idxs.slice(1).forEach((i) => {
                  firstPass[i].status = 'duplicate_in_file';
                  firstPass[i].errors.push({ code: 'DUPLICATE_IN_FILE', field: 'external_ref', message: 'Equivalent posting already appears earlier in this file' });
                });
              }
            }
            firstPass.forEach((item) => {
              if (item.status !== 'new_eligible') return;
              const dup = jobs.find((job) => job.dataSourceId === batch.dataSourceId && job.sourceUrl === item.canonicalUrl);
              if (dup) {
                item.status = 'duplicate_existing';
                item.errors.push({ code: 'DUPLICATE_EXISTING', field: 'external_ref', message: 'This source URL already exists; existing data was not changed' });
              }
            });
            firstPass.forEach((item) => { Object.assign(item, matchMockTaxonomy(item)); });
            importBatchRows.set(batch.id, firstPass);
            batch.payloadFingerprint = fingerprint;
            batch.status = 'validated';
          }
          const previewRows = importBatchRows.get(batch.id) || [];
          return response(config, 200, {
            batchId: batch.id,
            status: batch.status,
            headers: parsed.headers,
            sampleRows: previewRows.slice(0, 10).map((row) => row.mapped),
            totalRows: parsed.rows.length,
            stagedRows: previewRows.length,
            previewRows,
            counts: {
              newEligible: previewRows.filter((r) => r.status === 'new_eligible').length,
              duplicateExisting: previewRows.filter((r) => r.status === 'duplicate_existing').length,
              duplicateInFile: previewRows.filter((r) => r.status === 'duplicate_in_file').length,
              duplicateConflict: previewRows.filter((r) => r.status === 'duplicate_conflict').length,
              invalid: previewRows.filter((r) => r.status === 'invalid').length,
            },
            requiresMapping: false,
            replayed,
          });
        }

        if (action === 'cancel') {
          if (batch.status === 'cancelled') return response(config, 200, { id: batch.id, status: 'cancelled', replayed: true });
          if (batch.status === 'committed') return fail(axios, config, 409, 'BATCH_ALREADY_COMMITTED', 'A committed import batch cannot be cancelled.');
          batch.status = 'cancelled';
          return response(config, 200, { id: batch.id, status: 'cancelled', replayed: false });
        }

        if (action === 'confirm') {
          if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).join(',') !== 'sourceKind' || !['real', 'synthetic'].includes(body.sourceKind)) {
            return fail(axios, config, 422, 'VALIDATION_ERROR', 'Confirm request body must contain only sourceKind: real or synthetic.');
          }
          if (batch.status === 'committed') return response(config, 200, { id: batch.id, status: 'committed', replayed: true });
          if (batch.status !== 'validated') return fail(axios, config, 409, 'BATCH_NOT_CONFIRMABLE', 'Import batch is not ready to confirm.');
          if (marketSources.find((item) => item.id === batch.dataSourceId)?.sourceKind !== body.sourceKind) {
            return fail(axios, config, 409, 'IMPORT_SOURCE_KIND_MISMATCH', 'The source is not of the kind this import was approved for.');
          }
          const rows = importBatchRows.get(batch.id) || [];
          const hasConfirmable = rows.some((r) => ['new_eligible', 'duplicate_existing', 'duplicate_in_file', 'duplicate_conflict'].includes(r.status));
          if (!hasConfirmable) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Import batch has no confirmable rows.');
          const eligible = rows.filter((r) => r.status === 'new_eligible');
          const details = [];
          const careerLevels = new Set(['intern', 'fresher', 'junior', 'mid', 'senior', 'lead_other', 'unspecified']);
          eligible.forEach((r) => {
            if (r.mapped.level && !careerLevels.has(r.mapped.level)) {
              details.push({ rowNumber: r.rowNumber, field: 'level', issue: 'INVALID_CAREER_LEVEL', message: 'Level must match a supported V1 career level' });
            }
          });
          if (details.length > 0) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Import rows require corrections before confirmation', details);
          const source = marketSources.find((item) => item.id === batch.dataSourceId);
          eligible.forEach((r) => {
            if (jobs.some((job) => job.dataSourceId === batch.dataSourceId && job.sourceUrl === r.canonicalUrl)) return;
            const collectedAt = parseMockImportTimestamp(r.mapped.collected_at) || new Date().toISOString().slice(0, 23).replace('T', ' ');
            const sourcePublishedAt = parseMockImportTimestamp(r.mapped.source_published_at);
            jobs.unshift({
              id: `import-${batch.id}-${r.rowNumber}`,
              dataSourceId: batch.dataSourceId,
              sourceUrl: r.canonicalUrl,
              title: String(r.mapped.title).trim(),
              companyName: source?.publisherOwner || 'Imported source',
              canonicalRole: r.taxonomy.role ? { ...r.taxonomy.role } : { id: null, code: null, name: null },
              skillIds: r.taxonomy.skills.map((skill) => skill.id),
              itDomain: 'SE',
              careerLevel: r.mapped.level || 'unspecified',
              geography: source?.geographyScope || 'vn_onsite_hybrid',
              locationLabel: r.mapped.location || 'Not specified',
              sourceName: source?.name || 'Imported source',
              sourceKind: source?.sourceKind || 'synthetic',
              collectedAt: `${collectedAt.replace(' ', 'T')}Z`,
              sourcePublishedAt: sourcePublishedAt ? `${sourcePublishedAt.replace(' ', 'T')}Z` : null,
              sourceUpdatedAt: null,
              freshnessStatus: sourcePublishedAt ? 'known' : 'unknown',
            });
          });
          batch.status = 'committed';
          return response(config, 200, { id: batch.id, status: 'committed', replayed: false, committedRowCount: eligible.length, duplicateRowCount: rows.filter((row) => !['new_eligible', 'invalid'].includes(row.status)).length });
        }
      }
    }

    if (path === '/admin/market/data-sources' || path.startsWith('/admin/market/data-sources/')) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (!platformAdmin) return fail(axios, config, 403, 'FORBIDDEN', 'Platform Admin access is required.');
      if (path === '/admin/market/data-sources' && method === 'get') {
        const status = config.params?.status ?? url.searchParams.get('status');
        const after = config.params?.after ?? url.searchParams.get('after');
        const matching = marketSources.filter((source) => (!status || source.status === status) && (!after || Number(source.id) < Number(after)));
        const limit = Math.min(100, Math.max(1, Number(config.params?.limit ?? url.searchParams.get('limit')) || 20));
        const page = matching.slice(0, limit);
        return response(config, 200, page, { pagination: { nextAfter: matching.length > limit ? page.at(-1)?.id ?? null : null } });
      }
      if (path === '/admin/market/data-sources' && method === 'post') {
        const source = { ...body, id: String(1000 + marketSources.length + 1), status: 'candidate', createdByUserId: MOCK_USER.publicId, verifiedByUserId: null, verifiedAt: null };
        marketSources.unshift(source);
        return response(config, 201, source);
      }
      const sourceId = path.split('/').at(-1);
      const source = marketSources.find((item) => item.id === sourceId);
      if (!source) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Market data source not found.');
      if (method === 'get') return response(config, 200, source);
      if (method === 'patch' && body?.status) {
        if (!sourceAllowed(body.status, source)) return fail(axios, config, 409, 'INVALID_MARKET_SOURCE_TRANSITION', 'Market source status transition is not allowed.');
        source.status = body.status;
        return response(config, 200, source);
      }
      if (method === 'patch') {
        if (['verified_active', 'archived', 'rejected'].includes(source.status)) return fail(axios, config, 409, 'MARKET_SOURCE_TERMINAL', 'Source metadata cannot be edited in this state.');
        Object.assign(source, body);
        return response(config, 200, source);
      }
    }
    if (path === '/growth/profile' && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      return response(config, 200, { ...growthProfile });
    }
    if (path === '/growth/profile' && method === 'patch') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const nextHeadlineVisibility = body?.headlineVisibility ?? growthProfile.headlineVisibility;
      const nextBioVisibility = body?.bioVisibility ?? growthProfile.bioVisibility;
      if (!GROWTH_VISIBILITIES.has(nextHeadlineVisibility) || !GROWTH_VISIBILITIES.has(nextBioVisibility)) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Invalid profile visibility value.');
      }
      if (Object.hasOwn(body ?? {}, 'headline')) {
        growthProfile.headline = typeof body.headline === 'string' && body.headline.trim() ? body.headline.trim() : null;
      }
      if (Object.hasOwn(body ?? {}, 'bio')) {
        growthProfile.bio = typeof body.bio === 'string' && body.bio.trim() ? body.bio.trim() : null;
      }
      growthProfile.headlineVisibility = nextHeadlineVisibility;
      growthProfile.bioVisibility = nextBioVisibility;
      return response(config, 200, { ...growthProfile });
    }

    // --- Group B: Growth & Evidence Review Mock Fixtures (mock/dev mode only) ---
    if (path === '/growth/career-goals' && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const mine = growthGoals.filter((g) => g.ownerUserId === currentUser.userPublicId).map(({ ownerUserId, ...dto }) => dto);
      return response(config, 200, mine, { pagination: { mode: 'cursor', limit: 20, hasNext: false, nextCursor: null } });
    }
    if (path === '/growth/career-goals' && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const role = taxonomy.roles.find((r) => String(r.id) === String(body?.canonicalRoleId) && r.status === 'active');
      if (!role) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Choose an active canonical role.');
      const isPrimary = Boolean(body?.isPrimary);
      if (isPrimary) growthGoals.filter((g) => g.ownerUserId === currentUser.userPublicId).forEach((g) => { g.isPrimary = false; });
      const created = {
        id: `goal-${nextGrowthGoalId++}`,
        ownerUserId: currentUser.userPublicId,
        canonicalRoleId: role.id,
        roleCode: role.code,
        roleName: role.name,
        domainTrack: role.domainTrack,
        currentLevel: body?.currentLevel || null,
        targetDate: body?.targetDate || null,
        weeklyTimeBudget: body?.weeklyTimeBudget != null ? Number(body.weeklyTimeBudget) : null,
        isPrimary,
        status: 'active',
      };
      growthGoals.unshift(created);
      const { ownerUserId, ...dto } = created;
      return response(config, 201, dto);
    }
    const goalMatch = /^\/growth\/career-goals\/([^/]+)$/u.exec(path);
    if (goalMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const goalId = decodeURIComponent(goalMatch[1]);
      const idx = growthGoals.findIndex((g) => g.id === goalId && g.ownerUserId === currentUser.userPublicId);
      if (idx === -1) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Career goal was not found.');
      if (method === 'patch') {
        if (body?.isPrimary === true) growthGoals.filter((g) => g.ownerUserId === currentUser.userPublicId).forEach((g) => { g.isPrimary = false; });
        const target = growthGoals[idx];
        if (Object.hasOwn(body ?? {}, 'currentLevel')) target.currentLevel = body.currentLevel || null;
        if (Object.hasOwn(body ?? {}, 'targetDate')) target.targetDate = body.targetDate || null;
        if (Object.hasOwn(body ?? {}, 'weeklyTimeBudget')) target.weeklyTimeBudget = body.weeklyTimeBudget == null ? null : Number(body.weeklyTimeBudget);
        if (Object.hasOwn(body ?? {}, 'isPrimary')) target.isPrimary = Boolean(body.isPrimary);
        if (body?.status) target.status = body.status;
        const { ownerUserId, ...dto } = target;
        return response(config, 200, dto);
      }
      if (method === 'delete') {
        growthGoals.splice(idx, 1);
        return response(config, 200, { deleted: true, id: goalId });
      }
    }

    if (path === '/growth/skills' && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord();
      const mine = growthSkills
        .filter((s) => !currentUser || s.ownerUserId === currentUser.userPublicId)
        .map(({ ownerUserId, ownerDisplayName, ...dto }) => dto);
      return response(config, 200, mine, { pagination: { mode: 'cursor', limit: 20, hasNext: false, nextCursor: null } });
    }
    if (path === '/growth/skills' && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId, displayName: MOCK_USER.displayName };
      const skillMeta = taxonomy.skills.find((s) => String(s.id) === String(body?.canonicalSkillId) && s.status === 'active');
      if (!skillMeta) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Choose an active canonical skill.');
      if (growthSkills.some((s) => s.ownerUserId === currentUser.userPublicId && String(s.canonicalSkillId) === String(skillMeta.id))) {
        return fail(axios, config, 409, 'SKILL_ALREADY_EXISTS', 'This skill is already tracked.');
      }
      const created = {
        id: `us-${nextUserSkillId++}`,
        ownerUserId: currentUser.userPublicId,
        ownerDisplayName: currentUser.displayName,
        canonicalSkillId: skillMeta.id,
        skillCode: skillMeta.code,
        skillName: skillMeta.name,
        proficiencyLevel: ['beginner', 'intermediate', 'advanced'].includes(body?.proficiencyLevel) ? body.proficiencyLevel : 'beginner',
        verificationStatus: 'self_reported',
      };
      growthSkills.push(created);
      const { ownerUserId, ownerDisplayName, ...dto } = created;
      return response(config, 201, dto);
    }

    const evListMatch = /^\/growth\/skills\/([^/]+)\/evidences$/u.exec(path);
    if (evListMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const skillId = decodeURIComponent(evListMatch[1]);
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId, displayName: MOCK_USER.displayName };
      const skill = growthSkills.find((s) => s.id === skillId && s.ownerUserId === currentUser.userPublicId);
      if (!skill) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Skill was not found.');
      if (method === 'get') {
        const items = growthEvidences.filter((ev) => ev.userSkillId === skillId).map(toEvidenceDto);
        return response(config, 200, items, { pagination: { mode: 'cursor', limit: 20, hasNext: false, nextCursor: null } });
      }
      if (method === 'post') {
        const title = String(body?.title ?? '').trim();
        const safeUrl = validateSafeMockHttpUrl(body?.evidenceUrl);
        if (!title || !safeUrl) {
          return fail(axios, config, 422, 'VALIDATION_ERROR', 'Provide a title and a valid HTTP/HTTPS URL without embedded credentials.');
        }
        const created = {
          id: `ev-${nextEvidenceId++}`,
          userSkillId: skillId,
          ownerUserId: currentUser.userPublicId,
          ownerDisplayName: currentUser.displayName,
          skillName: skill.skillName,
          title,
          evidenceType: ['github', 'portfolio', 'public_demo', 'external_document'].includes(body?.evidenceType) ? body.evidenceType : 'github',
          evidenceUrl: safeUrl,
          description: typeof body?.description === 'string' && body.description.trim() ? body.description.trim() : null,
          completedOn: body?.completedOn || null,
          reviewStatus: 'unreviewed',
          visibility: 'private',
          hasReview: false,
          sharedOrganizationPublicIds: [],
          latestReview: null,
        };
        growthEvidences.unshift(created);
        return response(config, 201, toEvidenceDto(created));
      }
    }

    const evShareMatch = /^\/growth\/skills\/([^/]+)\/evidences\/([^/]+)\/share$/u.exec(path);
    if (evShareMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const skillId = decodeURIComponent(evShareMatch[1]);
      const evId = decodeURIComponent(evShareMatch[2]);
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const ev = growthEvidences.find((item) => item.id === evId && item.userSkillId === skillId && item.ownerUserId === currentUser.userPublicId);
      if (!ev) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Evidence was not found.');
      const orgId = String(body?.orgId ?? '').trim();
      if (!orgId) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Organization ID is required.');
      if (method === 'post') {
        if (!ev.sharedOrganizationPublicIds.includes(orgId)) ev.sharedOrganizationPublicIds.push(orgId);
        ev.visibility = 'org_reviewers';
        if (ev.reviewStatus === 'needs_revision') ev.reviewStatus = 'unreviewed';
        return response(config, 200, toEvidenceDto(ev));
      }
      if (method === 'delete') {
        ev.sharedOrganizationPublicIds = ev.sharedOrganizationPublicIds.filter((id) => id !== orgId);
        if (ev.sharedOrganizationPublicIds.length === 0) ev.visibility = 'private';
        return response(config, 200, toEvidenceDto(ev));
      }
    }

    const evItemMatch = /^\/growth\/skills\/([^/]+)\/evidences\/([^/]+)$/u.exec(path);
    if (evItemMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const skillId = decodeURIComponent(evItemMatch[1]);
      const evId = decodeURIComponent(evItemMatch[2]);
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const idx = growthEvidences.findIndex((item) => item.id === evId && item.userSkillId === skillId && item.ownerUserId === currentUser.userPublicId);
      if (idx === -1) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Evidence was not found.');
      const ev = growthEvidences[idx];
      if (method === 'patch') {
        if (!['unreviewed', 'needs_revision'].includes(ev.reviewStatus)) {
          return fail(axios, config, 409, 'INVALID_STATE_TRANSITION', 'Reviewed evidence cannot be modified in this state.');
        }
        if (Object.hasOwn(body ?? {}, 'title')) {
          const title = String(body.title ?? '').trim();
          if (!title) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Evidence title is required.');
          ev.title = title;
        }
        if (Object.hasOwn(body ?? {}, 'evidenceUrl')) {
          const safeUrl = validateSafeMockHttpUrl(body.evidenceUrl);
          if (!safeUrl) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Provide a valid HTTP/HTTPS URL without embedded credentials.');
          ev.evidenceUrl = safeUrl;
        }
        if (body?.evidenceType && ['github', 'portfolio', 'public_demo', 'external_document'].includes(body.evidenceType)) ev.evidenceType = body.evidenceType;
        if (Object.hasOwn(body ?? {}, 'description')) ev.description = body.description || null;
        if (Object.hasOwn(body ?? {}, 'completedOn')) ev.completedOn = body.completedOn || null;
        return response(config, 200, toEvidenceDto(ev));
      }
      if (method === 'delete') {
        if (ev.reviewStatus !== 'unreviewed' || ev.hasReview) {
          return fail(axios, config, 409, 'INVALID_STATE_TRANSITION', 'Only unreviewed evidence without review history can be deleted.');
        }
        growthEvidences.splice(idx, 1);
        return response(config, 200, { deleted: true, id: evId });
      }
    }

    const scGetMatch = /^\/growth\/skill-checks\/([^/]+)$/u.exec(path);
    if (scGetMatch && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const skillId = decodeURIComponent(scGetMatch[1]);
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const skill = growthSkills.find((s) => s.id === skillId && s.ownerUserId === currentUser.userPublicId);
      if (!skill) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Skill was not found.');
      const def = SKILL_CHECK_CATALOG[skill.skillCode] || null;
      return response(config, 200, {
        userSkill: { id: skill.id, skillCode: skill.skillCode, skillName: skill.skillName, verificationStatus: skill.verificationStatus },
        check: def ? {
          code: def.code,
          version: def.version,
          title: def.title,
          passingScorePct: def.passingScorePct,
          questions: def.questions.map(({ correctOptionId, ...q }) => q),
        } : null,
        attempts: skillCheckAttempts.filter((a) => a.userSkillId === skill.id),
        disclaimer: SKILL_CHECK_DISCLAIMER,
      });
    }

    const scAttemptMatch = /^\/growth\/skill-checks\/([^/]+)\/attempts$/u.exec(path);
    if (scAttemptMatch && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const checkCode = decodeURIComponent(scAttemptMatch[1]);
      const idempotencyKey = String(headerValue(config.headers, 'Idempotency-Key') || '').trim();
      if (!idempotencyKey) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Idempotency-Key header is required.');
      const replayKey = `${activeEmail || 'anon'}:${checkCode}:${idempotencyKey}`;
      if (skillCheckIdempotency.has(replayKey)) {
        const cached = skillCheckIdempotency.get(replayKey);
        return response(config, 200, { ...cached, replayed: true });
      }
      const def = Object.values(SKILL_CHECK_CATALOG).find((item) => item.code === checkCode);
      if (!def) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Skill Check was not found.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const skill = growthSkills.find((s) => s.id === String(body?.userSkillId) && s.ownerUserId === currentUser.userPublicId);
      if (!skill) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Skill was not found.');
      if (SKILL_CHECK_CATALOG[skill.skillCode]?.code !== checkCode) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Selected skill check does not match the specified user skill.');
      }
      const answers = Array.isArray(body?.answers) ? body.answers : [];
      let correctCount = 0;
      for (const question of def.questions) {
        const picked = answers.find((a) => a?.questionId === question.id);
        if (picked?.optionId === question.correctOptionId) correctCount += 1;
      }
      const totalQuestions = def.questions.length;
      const scorePct = Math.round((correctCount / totalQuestions) * 100);
      const passed = scorePct >= def.passingScorePct;
      if (passed && skill.verificationStatus === 'self_reported') {
        skill.verificationStatus = 'assessed';
      }
      const attempt = {
        id: `att-${nextAttemptId++}`,
        userSkillId: skill.id,
        skillCheckCode: def.code,
        skillCheckVersion: def.version,
        scorePct,
        passed,
        submittedAt: new Date().toISOString(),
      };
      skillCheckAttempts.unshift(attempt);
      const resultPayload = {
        replayed: false,
        attempt,
        userSkill: { id: skill.id, verificationStatus: skill.verificationStatus },
        passingScorePct: def.passingScorePct,
        correctCount,
        totalQuestions,
        reviewGuidance: [...def.reviewGuidance],
        disclaimer: SKILL_CHECK_DISCLAIMER,
      };
      skillCheckIdempotency.set(replayKey, resultPayload);
      return response(config, 201, resultPayload);
    }

    if (path === '/growth/gap-analysis' && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const requestedGoalId = url.searchParams.get('goalId');
      const goal = requestedGoalId
        ? growthGoals.find((g) => g.id === requestedGoalId && g.ownerUserId === currentUser.userPublicId)
        : growthGoals.find((g) => g.ownerUserId === currentUser.userPublicId && g.isPrimary && g.status === 'active') || null;
      if (!goal) {
        return response(config, 200, { goal: null, formula: null, items: [], limitations: [] });
      }
      const reqs = taxonomy.requirements.filter((r) => String(r.canonicalRoleId) === String(goal.canonicalRoleId));
      const items = reqs.map((req) => {
        const skillMeta = taxonomy.skills.find((s) => String(s.id) === String(req.canonicalSkillId));
        const userSkill = growthSkills.find((s) => s.ownerUserId === currentUser.userPublicId && String(s.canonicalSkillId) === String(req.canonicalSkillId));
        const hasVerifiedEvidence = userSkill && growthEvidences.some((ev) => ev.userSkillId === userSkill.id && ev.reviewStatus === 'approved');
        const evidenceState = !userSkill ? 'missing' : (hasVerifiedEvidence ? 'verified' : userSkill.verificationStatus);
        const status = !userSkill
          ? 'chưa có kỹ năng'
          : userSkill.proficiencyLevel === 'advanced'
            ? 'đáp ứng tốt'
            : userSkill.proficiencyLevel === 'intermediate'
              ? 'đang hoàn thiện'
              : 'cần bổ sung';
        const confidence = hasVerifiedEvidence ? 'high' : (userSkill?.verificationStatus === 'assessed' ? 'medium' : 'low');
        return {
          canonicalSkillId: req.canonicalSkillId,
          name: skillMeta?.name || `Skill #${req.canonicalSkillId}`,
          importance: req.importanceTier,
          weightPct: req.weightPct,
          status,
          evidenceState,
          confidence,
          dataMissing: userSkill ? null : 'Người học chưa khai báo kỹ năng này',
        };
      });
      return response(config, 200, {
        goal: { id: goal.id, roleName: goal.roleName, roleCode: goal.roleCode },
        formula: 'So sánh tất định giữa yêu cầu vai trò chuẩn và trạng thái kỹ năng/minh chứng hiện tại (không dùng AI — AI-UC-03 OFF trong V1).',
        items,
        limitations: [
          'Phân tích chỉ dựa trên dữ liệu synthetic demo và quy tắc tất định.',
          'Kết quả không thay thế đánh giá tuyển dụng thực tế hoặc chứng chỉ nghề nghiệp.',
        ],
      });
    }

    if (path === '/growth/roadmaps' && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const mine = growthRoadmaps.filter((r) => r.ownerUserId === currentUser.userPublicId).map(({ ownerUserId, ...dto }) => dto);
      return response(config, 200, mine, { pagination: { mode: 'cursor', limit: 20, hasNext: false, nextCursor: null } });
    }
    if (path === '/growth/roadmaps' && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const title = String(body?.title ?? '').trim();
      if (!title) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Roadmap title is required.');
      const created = { id: `rm-${nextRoadmapId++}`, ownerUserId: currentUser.userPublicId, title, careerGoalId: body?.careerGoalId || null, createdAt: new Date().toISOString() };
      growthRoadmaps.unshift(created);
      roadmapItemsById.set(created.id, []);
      const { ownerUserId, ...dto } = created;
      return response(config, 201, dto);
    }
    const rmOrderMatch = /^\/growth\/roadmaps\/([^/]+)\/items\/order$/u.exec(path);
    if (rmOrderMatch && method === 'put') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const roadmapId = decodeURIComponent(rmOrderMatch[1]);
      if (!growthRoadmaps.some((r) => r.id === roadmapId && r.ownerUserId === currentUser.userPublicId)) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Roadmap was not found.');
      const list = roadmapItemsById.get(roadmapId);
      if (!list) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Roadmap was not found.');
      const ids = Array.isArray(body?.itemIds) ? body.itemIds : [];
      if (ids.length !== list.length || new Set(ids).size !== list.length || ids.some((id) => !list.some((item) => item.id === id))) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'itemIds must contain every milestone ID exactly once.');
      }
      const reordered = ids.map((id, idx) => ({ ...list.find((item) => item.id === id), sortOrder: idx + 1 }));
      roadmapItemsById.set(roadmapId, reordered);
      return response(config, 200, reordered.map((item) => ({ ...item })));
    }
    const rmItemMatch = /^\/growth\/roadmaps\/([^/]+)\/items\/([^/]+)$/u.exec(path);
    if (rmItemMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const roadmapId = decodeURIComponent(rmItemMatch[1]);
      if (!growthRoadmaps.some((r) => r.id === roadmapId && r.ownerUserId === currentUser.userPublicId)) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Roadmap was not found.');
      const itemId = decodeURIComponent(rmItemMatch[2]);
      const list = roadmapItemsById.get(roadmapId);
      if (!list) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Roadmap was not found.');
      const idx = list.findIndex((item) => item.id === itemId);
      if (idx === -1) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Milestone was not found.');
      if (method === 'patch') {
        const target = list[idx];
        if (body?.status && ['not_started', 'in_progress', 'blocked', 'completed', 'skipped'].includes(body.status)) target.status = body.status;
        if (Object.hasOwn(body ?? {}, 'title') && String(body.title).trim()) target.title = String(body.title).trim();
        if (body?.priority && ['low', 'medium', 'high'].includes(body.priority)) target.priority = body.priority;
        if (Object.hasOwn(body ?? {}, 'dueDate')) target.dueDate = body.dueDate || null;
        return response(config, 200, { ...target });
      }
      if (method === 'delete') {
        list.splice(idx, 1);
        return response(config, 200, { deleted: true, id: itemId });
      }
    }
    const rmItemsMatch = /^\/growth\/roadmaps\/([^/]+)\/items$/u.exec(path);
    if (rmItemsMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const roadmapId = decodeURIComponent(rmItemsMatch[1]);
      if (!growthRoadmaps.some((r) => r.id === roadmapId && r.ownerUserId === currentUser.userPublicId)) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Roadmap was not found.');
      const list = roadmapItemsById.get(roadmapId);
      if (!list) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Roadmap was not found.');
      if (method === 'get') {
        return response(config, 200, list.map((item) => ({ ...item })), { pagination: { mode: 'cursor', limit: 50, hasNext: false, nextCursor: null } });
      }
      if (method === 'post') {
        const title = String(body?.title ?? '').trim();
        if (!title) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Milestone title is required.');
        const created = {
          id: `rmi-${nextRoadmapItemId++}`,
          roadmapId,
          title,
          status: 'not_started',
          priority: ['low', 'medium', 'high'].includes(body?.priority) ? body.priority : 'medium',
          dueDate: body?.dueDate || null,
          sortOrder: list.length + 1,
        };
        list.push(created);
        return response(config, 201, { ...created });
      }
    }
    const rmMatch = /^\/growth\/roadmaps\/([^/]+)$/u.exec(path);
    if (rmMatch && method === 'delete') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const roadmapId = decodeURIComponent(rmMatch[1]);
      const idx = growthRoadmaps.findIndex((r) => r.id === roadmapId && r.ownerUserId === currentUser.userPublicId);
      if (idx === -1) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Roadmap was not found.');
      growthRoadmaps.splice(idx, 1);
      roadmapItemsById.delete(roadmapId);
      return response(config, 200, { deleted: true, id: roadmapId });
    }

    if (path === '/growth/journals' && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const mine = growthJournals.filter((j) => j.ownerUserId === currentUser.userPublicId).map(({ ownerUserId, ...dto }) => dto);
      return response(config, 200, mine, { pagination: { mode: 'cursor', limit: 20, hasNext: false, nextCursor: null } });
    }
    if (path === '/growth/journals' && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const title = String(body?.title ?? '').trim();
      const text = String(body?.body ?? '').trim();
      if (!title || !text) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Journal title and body are required.');
      const created = { id: String(nextJournalId++), ownerUserId: currentUser.userPublicId, title, body: text, createdAt: new Date().toISOString() };
      growthJournals.unshift(created);
      const { ownerUserId, ...dto } = created;
      return response(config, 201, dto);
    }
    const journalConsentMatch = /^\/growth\/journals\/([^/]+)\/consents$/u.exec(path);
    if (journalConsentMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const journalId = decodeURIComponent(journalConsentMatch[1]);
      if (!growthJournals.some((j) => j.id === journalId && j.ownerUserId === currentUser.userPublicId)) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Journal was not found.');
      if (method === 'get') {
        return response(config, 200, journalConsents.filter((c) => c.journalId === journalId && c.ownerUserId === currentUser.userPublicId).map(({ ownerUserId, ...c }) => ({ ...c, grantee: { ...c.grantee } })));
      }
      if (method === 'post') {
        const granteeUserId = String(body?.granteeUserId ?? '').trim();
        const orgId = String(body?.orgId ?? '').trim();
        const purpose = String(body?.purpose ?? '').trim();
        if (!granteeUserId || !orgId || !purpose) {
          return fail(axios, config, 422, 'VALIDATION_ERROR', 'Grantee user ID, organization ID, and purpose are required.');
        }
        const grantee = users.find((u) => u.userPublicId === granteeUserId);
        const created = {
          consentId: `consent-${nextConsentId++}`,
          journalId,
          ownerUserId: currentUser.userPublicId,
          granteeUserId,
          grantee: { publicId: granteeUserId, displayName: grantee?.displayName || 'Authorized Reviewer' },
          orgId,
          purpose,
          status: 'active',
          createdAt: new Date().toISOString(),
        };
        journalConsents.unshift(created);
        const { ownerUserId, ...dto } = created;
        return response(config, 201, { ...dto, grantee: { ...dto.grantee } });
      }
    }
    const revokeConsentMatch = /^\/growth\/consents\/([^/]+)\/revoke$/u.exec(path);
    if (revokeConsentMatch && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const consentId = decodeURIComponent(revokeConsentMatch[1]);
      const consent = journalConsents.find((c) => c.consentId === consentId && c.ownerUserId === currentUser.userPublicId);
      if (!consent) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Consent record was not found.');
      consent.status = 'revoked';
      const { ownerUserId, ...dto } = consent;
      return response(config, 200, { ...dto, grantee: { ...dto.grantee } });
    }
    const journalMatch = /^\/growth\/journals\/([^/]+)$/u.exec(path);
    if (journalMatch) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const currentUser = activeUserRecord() || { userPublicId: MOCK_USER.publicId };
      const journalId = decodeURIComponent(journalMatch[1]);
      const idx = growthJournals.findIndex((j) => j.id === journalId && j.ownerUserId === currentUser.userPublicId);
      if (idx === -1) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Journal was not found.');
      if (method === 'patch') {
        const target = growthJournals[idx];
        if (Object.hasOwn(body ?? {}, 'title') && String(body.title).trim()) target.title = String(body.title).trim();
        if (Object.hasOwn(body ?? {}, 'body') && String(body.body).trim()) target.body = String(body.body).trim();
        const { ownerUserId, ...dto } = target;
        return response(config, 200, dto);
      }
      if (method === 'delete') {
        growthJournals.splice(idx, 1);
        return response(config, 200, { deleted: true, id: journalId });
      }
    }

    const evidenceReviewQueueMatch = /^\/orgs\/([^/]+)\/evidence-reviews$/u.exec(path);
    if (evidenceReviewQueueMatch && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const targetOrgId = decodeURIComponent(evidenceReviewQueueMatch[1]);
      const activeCtx = contextsForActiveUser().find((ctx) => ctx.organizationPublicId === targetOrgId);
      const isReviewer = Boolean(activeCtx?.roles?.some((role) => ['instructor', 'mentor'].includes(String(role).toLowerCase())));
      if (!isReviewer) {
        return fail(axios, config, 403, 'FORBIDDEN', 'Only assigned instructors or mentors can review shared evidence.');
      }
      const currentUser = activeUserRecord();
      const pending = growthEvidences
        .filter((ev) => ev.sharedOrganizationPublicIds.includes(targetOrgId)
          && ev.reviewStatus === 'unreviewed'
          && (!currentUser || ev.ownerUserId !== currentUser.userPublicId))
        .map((ev) => ({
          evidenceId: ev.id,
          userSkillId: ev.userSkillId,
          title: ev.title,
          description: ev.description,
          evidenceType: ev.evidenceType,
          evidenceUrl: ev.evidenceUrl,
          completedOn: ev.completedOn,
          skill: { id: ev.userSkillId, name: ev.skillName },
          owner: { publicId: ev.ownerUserId, displayName: ev.ownerDisplayName },
        }));
      return response(config, 200, pending, { pagination: { mode: 'cursor', limit: 20, hasNext: false, nextCursor: null } });
    }
    const evidenceDecisionMatch = /^\/orgs\/([^/]+)\/evidence-reviews\/([^/]+)\/decision$/u.exec(path);
    if (evidenceDecisionMatch && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const targetOrgId = decodeURIComponent(evidenceDecisionMatch[1]);
      const evidenceId = decodeURIComponent(evidenceDecisionMatch[2]);
      const activeCtx = contextsForActiveUser().find((ctx) => ctx.organizationPublicId === targetOrgId);
      const isReviewer = Boolean(activeCtx?.roles?.some((role) => ['instructor', 'mentor'].includes(String(role).toLowerCase())));
      if (!isReviewer) {
        return fail(axios, config, 403, 'FORBIDDEN', 'Only assigned instructors or mentors can decide evidence reviews.');
      }
      const ev = growthEvidences.find((item) => item.id === evidenceId && item.sharedOrganizationPublicIds.includes(targetOrgId));
      if (!ev) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Shared evidence was not found in this organization.');
      const currentUser = activeUserRecord();
      if (currentUser && ev.ownerUserId === currentUser.userPublicId) {
        return fail(axios, config, 403, 'SELF_REVIEW_FORBIDDEN', 'Reviewers cannot verify their own evidence.');
      }
      if (ev.reviewStatus !== 'unreviewed') {
        return fail(axios, config, 409, 'INVALID_STATE_TRANSITION', 'Only unreviewed shared evidence can be decided.');
      }
      const outcome = body?.outcome;
      if (!['approved', 'needs_revision', 'rejected'].includes(outcome)) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Outcome must be approved, needs_revision, or rejected.');
      }
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';
      if (['needs_revision', 'rejected'].includes(outcome) && !notes) {
        return fail(axios, config, 422, 'VALIDATION_ERROR', 'Notes are required when requesting revision or rejecting evidence.');
      }
      ev.reviewStatus = outcome;
      ev.hasReview = true;
      ev.latestReview = {
        outcome,
        comment: notes || null,
        reviewedAt: new Date().toISOString(),
      };
      if (outcome === 'approved') {
        const ownerSkill = growthSkills.find((s) => s.id === ev.userSkillId);
        if (ownerSkill) ownerSkill.verificationStatus = 'verified';
      }
      return response(config, 200, {
        evidenceId: ev.id,
        reviewStatus: ev.reviewStatus,
        notes: ev.latestReview.comment,
        reviewedAt: ev.latestReview.reviewedAt,
      });
    }
    if (path === '/onboarding/active' && method === 'get') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Vui lòng đăng nhập để tiếp tục.');
      const organizationPublicId = url.searchParams.get('orgId');
      const groupPublicId = url.searchParams.get('groupId');
      const rawContext = url.searchParams.get('context');
      const contextType = rawContext || (groupPublicId ? 'group' : (organizationPublicId ? 'organization' : 'personal'));
      const activeContexts = contextsForActiveUser();
      const emailKey = activeEmail || 'mock';
      const activeRecord = activeUserRecord();
      const platformRoleList = activeRecord?.platformRoles || [];

      let resolvedRoles = ['learner'];
      let effectiveRole = 'learner';
      let programKey = 'learnloop-core';
      let contextDto = { type: 'personal', role: 'learner' };

      if (contextType === 'group') {
        if (groupPublicId !== MOCK_GROUP_ID) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Nhóm cộng đồng không tồn tại.');
        if (emailKey !== 'group-mod@example.test') return fail(axios, config, 403, 'FORBIDDEN', 'Bạn không có quyền điều phối nhóm này.');
        resolvedRoles = ['group_moderator'];
        effectiveRole = 'group_moderator';
        programKey = `learnloop-core:group:${MOCK_GROUP_ID}:group_moderator`;
        contextDto = { type: 'group', groupPublicId: MOCK_GROUP_ID, role: 'group_moderator' };
      } else if (contextType === 'platform') {
        const eff = platformRoleList.includes('platform_admin')
          ? 'platform_admin'
          : (platformRoleList.includes('platform_moderator') ? 'platform_moderator' : null);
        if (!eff) return fail(axios, config, 403, 'FORBIDDEN', 'Bạn không có quyền truy cập khu vực quản trị nền tảng.');
        resolvedRoles = [eff];
        effectiveRole = eff;
        programKey = `learnloop-core:platform:${eff}`;
        contextDto = { type: 'platform', role: eff };
      } else if (contextType === 'organization') {
        const selectedContext = activeContexts.find((ctx) => ctx.organizationPublicId === organizationPublicId);
        if (!selectedContext) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Tổ chức không tồn tại.');
        const orgRoles = (selectedContext.roles || []).map((r) => String(r).toLowerCase());
        const priority = ['org_admin', 'instructor', 'mentor', 'employer', 'learner'];
        effectiveRole = priority.find((r) => orgRoles.includes(r)) || 'learner';
        resolvedRoles = [effectiveRole];
        programKey = `learnloop-core:org:${organizationPublicId}:${effectiveRole}`;
        contextDto = { type: 'organization', organizationPublicId, role: effectiveRole };
      } else {
        const hasPlatformOnly = !platformRoleList.includes('learner') && platformRoleList.some((r) => ['platform_admin', 'platform_moderator'].includes(r));
        if (hasPlatformOnly) {
          effectiveRole = platformRoleList.includes('platform_admin') ? 'platform_admin' : 'platform_moderator';
          resolvedRoles = [effectiveRole];
          programKey = `learnloop-core:platform:${effectiveRole}`;
          contextDto = { type: 'platform', role: effectiveRole };
        }
      }

      const scope = `${emailKey}:${programKey}`;
      // Seed Cohort A PENDING markers for all 8 independent contexts in mock mode.
      if (!onboardingProgress.has(scope)) {
        if (emailKey === 'existing-v1@example.test' && contextType === 'personal') {
          onboardingProgress.set(scope, { latestCompletedVersion: '1.0', dismissedMajorVersion: 1, steps: {} });
        } else if (
          (emailKey === 'learner@example.test' && contextType === 'personal')
          || (['platform-admin@example.test', 'platform-mod@example.test'].includes(emailKey) && (contextType === 'platform' || contextType === 'personal'))
          || (['instructor@example.test', 'mentor@example.test', 'org-admin@example.test', 'employer@example.test'].includes(emailKey) && contextType === 'organization')
          || (emailKey === 'group-mod@example.test' && contextType === 'group')
        ) {
          onboardingProgress.set(scope, { latestCompletedVersion: null, dismissedMajorVersion: null, steps: {} });
        }
      }
      const progress = onboardingProgress.get(scope) || null;
      const hintKey = `${emailKey}:${organizationPublicId || 'personal'}:workspace.home`;
      const roleSet = new Set(resolvedRoles);
      const STANDARD_ROLES = ['learner', 'instructor', 'mentor', 'employer', 'org_admin', 'platform_admin', 'platform_moderator'];
      const fullTourDefs = [
        { key: 'tour.intro', kind: 'tour', section: 'welcome', sectionLabel: 'Giới thiệu LearnLoop', title: 'Làm quen với không gian làm việc của bạn', description: 'LearnLoop kết nối thị trường việc làm IT, hồ sơ kỹ năng có minh chứng, hỗ trợ học tập và cộng đồng trao đổi.', actionGuide: ['Bạn luôn có thể nhấn Tạm dừng để quay lại bất cứ lúc nào.'], roles: STANDARD_ROLES, capability: 'workspace', anchor: 'app.home', routePath: '/app' },
        { key: 'tour.home', kind: 'tour', section: 'navigation', sectionLabel: 'Tổng quan và điều hướng', title: 'Trang tổng quan theo vai trò', description: 'Trung tâm điều phối theo vai trò với số liệu và lối tắt trực tiếp từ hệ thống.', actionGuide: ['Xem nhanh tác vụ ưu tiên theo ngữ cảnh đang chọn.'], roles: STANDARD_ROLES, capability: 'workspace', anchor: 'app.home', routePath: '/app' },
        { key: 'tour.context_switcher', kind: 'tour', section: 'navigation', sectionLabel: 'Tổng quan và điều hướng', title: 'Chuyển đổi giữa cá nhân và tổ chức', description: 'Chuyển giữa Không gian cá nhân và Tổ chức đã duyệt mà không trộn lẫn dữ liệu.', roles: STANDARD_ROLES, capability: 'workspace', anchor: 'app.context_switcher', routePath: '/app' },
        { key: 'tour.help_center', kind: 'tour', section: 'navigation', sectionLabel: 'Tổng quan và điều hướng', title: 'Trung tâm hướng dẫn', description: 'Phát lại hướng dẫn bất kỳ lúc nào mà không làm mất tiến độ đã hoàn thành.', roles: STANDARD_ROLES, capability: 'workspace', anchor: 'app.help', routePath: '/help' },
        { key: 'tour.account', kind: 'tour', section: 'navigation', sectionLabel: 'Tổng quan và điều hướng', title: 'Tài khoản, giao diện và phiên đăng nhập', description: 'Quản lý giao diện sáng/tối, mật khẩu và phiên đăng nhập trên các thiết bị.', roles: STANDARD_ROLES, capability: 'account_settings', anchor: 'app.account', routePath: '/settings/account' },
        { key: 'tour.learner_market_jobs', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Khám phá việc làm IT', description: 'Tìm kiếm và lọc tin tuyển dụng đã kiểm duyệt nguồn.', roles: ['learner'], capability: 'market_insights', anchor: 'market.jobs', routePath: '/market/jobs' },
        { key: 'tour.learner_watchlists', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Danh sách theo dõi cá nhân', description: 'Lưu lại vị trí, vai trò và kỹ năng bạn quan tâm để theo dõi tập trung.', roles: ['learner'], capability: 'market_insights', anchor: 'market.watchlists', routePath: '/market/watchlists' },
        { key: 'tour.learner_market_reports', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Báo cáo thị trường và từ điển kỹ năng', description: 'Xem biểu đồ kỹ năng nổi bật theo vai trò và tra cứu Từ điển kỹ năng chuẩn.', roles: ['learner'], capability: 'market_insights', anchor: 'market.aggregate_insights', routePath: '/market/reports' },
        { key: 'tour.learning_growth', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Hồ sơ kỹ năng, mục tiêu, lộ trình và minh chứng', description: 'Thiết lập mục tiêu nghề nghiệp, phân tích Khoảng cách kỹ năng, Lộ trình học và Tự đánh giá kỹ năng.', roles: ['learner'], capability: 'learning_growth', anchor: 'growth.career_goals', routePath: '/growth/profile' },
        { key: 'tour.learner_safe_feedback', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Gửi phản hồi an toàn', description: 'Gửi góp ý hoặc khó khăn trong học tập cho tổ chức. Người nhận và người xử lý không thấy danh tính của bạn.', roles: ['learner'], capability: 'learning_support', anchor: 'support.feedback', routePath: '/orgs/:orgId/support/feedback' },
        { key: 'tour.learner_pulse_support', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Check-in học tập và theo dõi phản hồi', description: 'Ghi nhận mức độ tự tin định kỳ và theo dõi tiến trình hỗ trợ.', roles: ['learner'], capability: 'learning_support', anchor: 'growth.pulses', routePath: '/growth/pulses' },
        { key: 'tour.learner_feedback_cases', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Hồ sơ phản hồi của tôi', description: 'Theo dõi trạng thái và phản hồi từ người phụ trách.', roles: ['learner'], capability: 'learning_support', anchor: 'support.my_cases', routePath: '/me/feedback-cases' },
        { key: 'tour.learner_community', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Cộng đồng học tập và nhóm trao đổi', description: 'Khám phá nhóm học tập, đăng bài, bình luận 2 cấp và thả cảm xúc bật/tắt.', roles: ['learner'], capability: 'community', anchor: 'app.community', routePath: '/community' },
        { key: 'tour.support_queue', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Hàng đợi hỗ trợ người học', description: 'Tiếp nhận, lọc theo trạng thái và phản hồi hồ sơ học tập trong tổ chức.', roles: ['instructor', 'mentor'], capability: 'support_cases', anchor: 'support.case_queue', routePath: '/orgs/:orgId/support/cases' },
        { key: 'tour.evidence_review', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Duyệt minh chứng kỹ năng', description: 'Kiểm tra minh chứng người học chia sẻ với tổ chức, phê duyệt hoặc yêu cầu bổ sung.', roles: ['instructor', 'mentor'], capability: 'evidence_review', anchor: 'organization.evidence_review', routePath: '/orgs/:orgId/reviews/evidence' },
        { key: 'tour.shared_journals', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Nhật ký người học chia sẻ với bạn', description: 'Đọc các nhật ký mà người học đang chủ động cấp quyền cho bạn trong tổ chức này.', roles: ['instructor', 'mentor'], capability: 'support_cases', anchor: 'support.shared_journals', routePath: '/orgs/:orgId/shared-journals' },
        { key: 'tour.instructor_education', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Phân tích giáo dục theo nhóm', description: 'Xem báo cáo tổng hợp bảo vệ quyền riêng tư khi chưa đủ 10 người đóng góp.', roles: ['instructor'], capability: 'education_analytics', anchor: 'education.analytics', routePath: '/orgs/:orgId/education/analytics' },
        { key: 'tour.instructor_proposals', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Đề xuất cải tiến và Bạn nói – Chúng tôi thực hiện', description: 'Chuyển các tín hiệu lặp lại thành đề xuất cải tiến chương trình.', roles: ['instructor'], capability: 'education_analytics', anchor: 'education.proposals', routePath: '/orgs/:orgId/education/proposals' },
        { key: 'tour.mentor_yswd', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Bạn nói – Chúng tôi thực hiện (chỉ đọc)', description: 'Theo dõi cải tiến đã công bố. Vai trò Cố vấn không truy cập phân tích giáo dục chi tiết.', roles: ['mentor'], capability: 'education_yswd', anchor: 'education.yswd', routePath: '/orgs/:orgId/education/proposals' },
        { key: 'tour.organization_members', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Quản lý thành viên tổ chức', description: 'Phân công trực tiếp vai trò cho tài khoản đã xác minh email trong tổ chức.', roles: ['org_admin'], capability: 'organization_members', anchor: 'organization.direct_assignment', routePath: '/orgs/:orgId/admin/members' },
        { key: 'tour.org_education_structure', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Cơ cấu đào tạo của tổ chức', description: 'Tạo đơn vị, chương trình và khóa đào tạo, rồi thêm người học, giảng viên và cố vấn vào từng khóa.', roles: ['org_admin'], capability: 'education_analytics', anchor: 'education.structure', routePath: '/orgs/:orgId/admin/education-structure' },
        { key: 'tour.org_audit_logs', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Nhật ký kiểm toán tổ chức', description: 'Tra cứu lịch sử phân quyền và thao tác quản trị quan trọng.', roles: ['org_admin'], capability: 'organization_audit', anchor: 'organization.audit_logs', routePath: '/orgs/:orgId/admin/audit-logs' },
        { key: 'tour.org_admin_cases', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Hàng đợi hỗ trợ trong tổ chức', description: 'Giám sát và phối hợp xử lý các hồ sơ hỗ trợ học tập.', roles: ['org_admin'], capability: 'support_cases', anchor: 'support.case_queue', routePath: '/orgs/:orgId/support/cases' },
        { key: 'tour.org_admin_analytics', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Phân tích giáo dục tổ chức', description: 'Theo dõi chỉ số tổng hợp đáp ứng ngưỡng riêng tư tối thiểu 10 người đóng góp.', roles: ['org_admin'], capability: 'education_analytics', anchor: 'education.analytics', routePath: '/orgs/:orgId/education/analytics' },
        { key: 'tour.org_education', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Phê duyệt đề xuất cải tiến và Bạn nói – Chúng tôi thực hiện', description: 'Phê duyệt đề xuất và công bố kết quả cải tiến chương trình.', roles: ['org_admin'], capability: 'education_analytics', anchor: 'education.proposals', routePath: '/orgs/:orgId/education/proposals' },
        { key: 'tour.market_insights', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Báo cáo thị trường và nguồn dữ liệu', description: 'Theo dõi xu hướng kỹ năng cốt lõi theo kỳ và nhãn nguồn minh bạch.', roles: ['employer'], capability: 'market_insights', anchor: 'market.aggregate_insights', routePath: '/market/reports' },
        { key: 'tour.employer_taxonomy', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Từ điển vai trò và kỹ năng chuẩn', description: 'Tra cứu vai trò và kỹ năng chuẩn dùng chung trong toàn hệ thống.', roles: ['employer'], capability: 'market_insights', anchor: 'market.taxonomy', routePath: '/market/taxonomy' },
        { key: 'tour.employer_education', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Phân tích tổng hợp và kết quả công bố (chỉ đọc)', description: 'Xem các chỉ số tổng hợp được phép chia sẻ cho Nhà tuyển dụng.', roles: ['employer'], capability: 'education_analytics', anchor: 'education.analytics', routePath: '/orgs/:orgId/education/analytics' },
        { key: 'tour.platform_review', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Hàng đợi kiểm duyệt cộng đồng', description: 'Rà soát báo cáo vi phạm được chuyển cấp và xử lý theo quy ước cộng đồng.', roles: ['platform_admin', 'platform_moderator'], capability: 'platform_review', anchor: 'platform.review', routePath: '/platform-admin/moderation' },
        { key: 'tour.platform_orgs_users', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Quản trị tổ chức', description: 'Duyệt, tạm khóa hoặc mở lại tổ chức mà không ảnh hưởng Không gian cá nhân.', roles: ['platform_admin'], capability: 'platform_admin', anchor: 'platform.orgs', routePath: '/platform-admin/orgs' },
        { key: 'tour.platform_users_audit', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Người dùng và nhật ký kiểm toán nền tảng', description: 'Quản lý trạng thái tài khoản, quyền điều phối và đối soát lịch sử thay đổi.', roles: ['platform_admin'], capability: 'platform_admin', anchor: 'platform.users', routePath: '/platform-admin/users' },
        { key: 'tour.platform_market_ops', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Thẩm định nguồn dữ liệu thị trường IT', description: 'Thẩm định 9 tiêu chí nguồn gốc trước khi kích hoạt nguồn tuyển dụng.', roles: ['platform_admin'], capability: 'platform_market_ops', anchor: 'platform.market_sources', routePath: '/platform-admin/market/sources' },
        { key: 'tour.platform_market_imports', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Nhập tệp CSV an toàn', description: 'Tải lên, xem trước lỗi và xác nhận có kiểm soát dữ liệu tuyển dụng.', roles: ['platform_admin'], capability: 'platform_market_ops', anchor: 'platform.market_imports', routePath: '/platform-admin/market/imports' },
        { key: 'tour.platform_market_taxonomy', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Quản trị từ điển kỹ năng và vai trò', description: 'Duyệt các đề xuất kỹ năng hoặc vai trò chuẩn dùng chung.', roles: ['platform_admin'], capability: 'platform_market_ops', anchor: 'platform.market_taxonomy', routePath: '/platform-admin/market/taxonomy' },
        { key: 'tour.platform_exceptional', kind: 'tour', section: 'modules', sectionLabel: 'Các phân hệ theo vai trò', title: 'Truy xuất ngoại lệ có phê duyệt', description: 'Chỉ dùng khi có mã phê duyệt hợp lệ, lý do cụ thể và xác thực lại mật khẩu.', roles: ['platform_admin'], capability: 'platform_exceptional', anchor: 'platform.support_audit', routePath: '/platform-admin/support-audit' },
        { key: 'tour.group_moderator_intro', kind: 'tour', section: 'welcome', sectionLabel: 'Giới thiệu điều phối nhóm', title: 'Bạn đang điều phối nhóm học tập này', description: 'Vai trò Điều phối viên nhóm chỉ áp dụng trong phạm vi nhóm được giao phụ trách.', roles: ['group_moderator'], capability: 'group_moderation', anchor: 'community.group_moderation', routePath: '/community/groups/:groupId/moderation' },
        { key: 'tour.group_moderator_queue', kind: 'tour', section: 'modules', sectionLabel: 'Kiểm duyệt trong phạm vi nhóm', title: 'Rà soát báo cáo vi phạm của nhóm', description: 'Kiểm tra bài viết hoặc bình luận bị báo cáo và ghi lý do xử lý minh bạch.', roles: ['group_moderator'], capability: 'group_moderation', anchor: 'community.group_moderation', routePath: '/community/groups/:groupId/moderation' },
        { key: 'tour.workflow_learner', kind: 'tour', section: 'workflows', sectionLabel: 'Quy trình sử dụng chính', title: 'Chu trình Thị trường → Mục tiêu → Minh chứng', description: 'Kết nối nhu cầu tuyển dụng IT với mục tiêu cá nhân và minh chứng xác thực.', roles: ['learner'], capability: 'learning_growth', anchor: 'growth.career_goals', routePath: '/growth/profile' },
        { key: 'tour.workflow_instructor', kind: 'tour', section: 'workflows', sectionLabel: 'Quy trình sử dụng chính', title: 'Chu trình đồng hành: Hỗ trợ → Theo dõi → Cải tiến', description: 'Xử lý yêu cầu hỗ trợ, theo dõi người học và chuyển điều rút ra thành cải tiến.', roles: ['instructor', 'mentor'], capability: 'support_cases', anchor: 'support.case_queue', routePath: '/orgs/:orgId/support/cases' },
        { key: 'tour.workflow_org_admin', kind: 'tour', section: 'workflows', sectionLabel: 'Quy trình sử dụng chính', title: 'Chu trình Phân quyền → Giám sát → Phê duyệt', description: 'Phân công vai trò đúng quyền, theo dõi báo cáo tổng hợp và đối soát kiểm toán.', roles: ['org_admin'], capability: 'organization_members', anchor: 'organization.direct_assignment', routePath: '/orgs/:orgId/admin/members' },
        { key: 'tour.workflow_employer', kind: 'tour', section: 'workflows', sectionLabel: 'Quy trình sử dụng chính', title: 'Chu trình Đối chiếu thị trường → Kỹ năng chuẩn', description: 'Kết hợp Báo cáo thị trường và Từ điển kỹ năng để đối chiếu năng lực chuẩn.', roles: ['employer'], capability: 'market_insights', anchor: 'market.aggregate_insights', routePath: '/market/reports' },
        { key: 'tour.workflow_platform_admin', kind: 'tour', section: 'workflows', sectionLabel: 'Quy trình sử dụng chính', title: 'Chu trình Thẩm định → Nhập dữ liệu → Kiểm toán', description: 'Thẩm định nguồn dữ liệu, nhập CSV an toàn và kiểm tra nhật ký hệ thống.', roles: ['platform_admin'], capability: 'platform_market_ops', anchor: 'platform.market_sources', routePath: '/platform-admin/market/sources' },
        { key: 'tour.workflow_platform_mod', kind: 'tour', section: 'workflows', sectionLabel: 'Quy trình sử dụng chính', title: 'Chu trình Rà soát → Xử lý → Ghi nhận', description: 'Xử lý báo cáo vi phạm đúng quy ước và bảo vệ quyền riêng tư người báo cáo.', roles: ['platform_moderator'], capability: 'platform_review', anchor: 'platform.review', routePath: '/platform-admin/moderation' },
        { key: 'tour.workflow_group_mod', kind: 'tour', section: 'workflows', sectionLabel: 'Quy trình sử dụng chính', title: 'Chu trình Tiếp nhận → Xử lý đúng phạm vi', description: 'Chỉ xử lý nội dung thuộc nhóm được giao và chuyển cấp nếu vượt phạm vi.', roles: ['group_moderator'], capability: 'group_moderation', anchor: 'community.group_moderation', routePath: '/community/groups/:groupId/moderation' },
      ];
      const tourDefs = fullTourDefs
        .filter((entry) => entry.roles.some((r) => roleSet.has(r)) && (contextType === 'organization' || !entry.routePath?.includes(':orgId')))
        .map(({ roles: _r, ...rest }) => rest);
      const steps = tourDefs.map((step) => ({ ...step, progressStatus: progress?.steps?.[step.key] || null }));
      const completedTourSteps = steps.filter((s) => s.progressStatus === 'completed').length;
      const skippedTourSteps = steps.filter((s) => s.progressStatus === 'skipped').length;
      const doneCount = completedTourSteps + skippedTourSteps;
      const hasPriorCompletion = typeof progress?.latestCompletedVersion === 'string' && progress.latestCompletedVersion.trim() !== '';
      const isDismissed = Number(progress?.dismissedMajorVersion) >= 2;
      const isAllDone = doneCount === steps.length;

      let onboardingStatus = 'NOT_APPLICABLE';
      let cohort = 'EXISTING';
      let showWelcome = false;
      let shouldAutoStart = false;
      let resumeStepKey = null;

      if (progress) {
        if (hasPriorCompletion || isDismissed || isAllDone) {
          onboardingStatus = 'COMPLETED';
          cohort = hasPriorCompletion && progress.latestCompletedVersion !== '2.0' ? 'EXISTING' : 'ENROLLED';
        } else if (doneCount === 0) {
          onboardingStatus = 'PENDING';
          cohort = 'NEW';
          showWelcome = true;
          shouldAutoStart = true;
        } else {
          onboardingStatus = 'IN_PROGRESS';
          cohort = 'NEW';
          showWelcome = true;
          shouldAutoStart = true;
          resumeStepKey = steps.find((s) => !['completed', 'skipped'].includes(s.progressStatus))?.key || null;
        }
      }

      const completedSections = [];
      for (const sec of ['welcome', 'navigation', 'modules', 'workflows']) {
        const secSteps = steps.filter((s) => s.section === sec);
        if (secSteps.length && secSteps.every((s) => ['completed', 'skipped'].includes(s.progressStatus))) completedSections.push(sec);
      }
      return response(config, 200, {
        programKey,
        programVersion: '2.0',
        cohort,
        onboardingStatus,
        latestCompletedVersion: progress?.latestCompletedVersion || null,
        dismissedMajorVersion: progress?.dismissedMajorVersion || null,
        showWelcome,
        showMajorUpdatePrompt: false,
        shouldAutoStart,
        resumeStepKey,
        progressSummary: {
          totalTourSteps: steps.length,
          completedTourSteps,
          skippedTourSteps,
          percentComplete: hasPriorCompletion || isDismissed ? 100 : (steps.length ? Math.round((doneCount / steps.length) * 100) : 100),
          completedSections,
        },
        context: contextDto,
        filteredSteps: [
          { key: 'welcome.workspace', kind: 'welcome', section: 'welcome', sectionLabel: 'Giới thiệu LearnLoop', title: 'Chào mừng bạn đến với LearnLoop!', description: 'Chúng tôi sẽ cùng bạn khám phá các khu vực và chức năng phù hợp với vai trò của bạn. Sau phần giới thiệu, bạn sẽ biết cách sử dụng LearnLoop trong những hoạt động hằng ngày.', actionGuide: ['Hướng dẫn được thiết kế theo đúng không gian và vai trò hiện tại.', 'Bạn có thể tạm dừng và tiếp tục vào lần sau.', 'Bạn luôn có thể xem lại trong Trung tâm hướng dẫn.'], capability: 'workspace', anchor: 'app.home', routePath: '/app' },
          ...steps,
          ...(contextType === 'group' ? [] : [
            { key: 'checklist.profile', kind: 'checklist', section: 'completion', sectionLabel: 'Hoàn tất thiết lập', title: 'Kiểm tra cài đặt tài khoản và giao diện', description: 'Chọn giao diện sáng, tối hoặc theo hệ thống và xác nhận thông tin hiển thị.', capability: 'account_settings', anchor: 'app.account', routePath: '/settings/account', optional: true, progressStatus: progress?.steps?.['checklist.profile'] || null },
          ]),
          ...(roleSet.has('learner') && contextType === 'personal' ? [
            { key: 'hint.workspace', kind: 'hint', contextKey: 'workspace.home', title: 'Chuyển không gian làm việc khi cần', description: 'Không gian tổ chức sẽ thay đổi bộ công cụ hiển thị. Không gian cá nhân luôn được tách biệt.', capability: 'workspace', anchor: 'app.context_switcher', routePath: '/app', dismissed: onboardingDismissals.has(hintKey) },
          ] : []),
        ],
      });
    }
    if (path === '/onboarding/progress' && method === 'patch') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Vui lòng đăng nhập để tiếp tục.');
      if (!body || body.programVersion !== '2.0' || !['start_tour', 'pause_tour', 'complete_step', 'skip_step', 'dismiss_major_tour', 'replay'].includes(body.action)) return fail(axios, config, 422, 'VALIDATION_ERROR', 'Yêu cầu cập nhật hướng dẫn không hợp lệ.');
      const organizationPublicId = url.searchParams.get('orgId');
      const groupPublicId = url.searchParams.get('groupId');
      const rawContext = url.searchParams.get('context');
      const contextType = rawContext || (groupPublicId ? 'group' : (organizationPublicId ? 'organization' : 'personal'));
      const activeContexts = contextsForActiveUser();
      const activeRecord = activeUserRecord();
      const platformRoleList = activeRecord?.platformRoles || [];
      let effectiveRole = 'learner';
      let programKey = 'learnloop-core';
      if (contextType === 'group') {
        if (groupPublicId !== MOCK_GROUP_ID || activeEmail !== 'group-mod@example.test') return fail(axios, config, 403, 'FORBIDDEN', 'Bạn không có quyền điều phối nhóm này.');
        effectiveRole = 'group_moderator';
        programKey = `learnloop-core:group:${MOCK_GROUP_ID}:group_moderator`;
      } else if (contextType === 'platform') {
        effectiveRole = platformRoleList.includes('platform_admin') ? 'platform_admin' : (platformRoleList.includes('platform_moderator') ? 'platform_moderator' : null);
        if (!effectiveRole) return fail(axios, config, 403, 'FORBIDDEN', 'Bạn không có quyền truy cập khu vực quản trị nền tảng.');
        programKey = `learnloop-core:platform:${effectiveRole}`;
      } else if (contextType === 'organization') {
        const selectedContext = activeContexts.find((ctx) => ctx.organizationPublicId === organizationPublicId);
        if (!selectedContext) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Tổ chức không tồn tại.');
        const orgRoles = (selectedContext.roles || []).map((r) => String(r).toLowerCase());
        effectiveRole = ['org_admin', 'instructor', 'mentor', 'employer', 'learner'].find((r) => orgRoles.includes(r)) || 'learner';
        programKey = `learnloop-core:org:${organizationPublicId}:${effectiveRole}`;
      } else if (!platformRoleList.includes('learner') && platformRoleList.some((r) => ['platform_admin', 'platform_moderator'].includes(r))) {
        effectiveRole = platformRoleList.includes('platform_admin') ? 'platform_admin' : 'platform_moderator';
        programKey = `learnloop-core:platform:${effectiveRole}`;
      }
      if (body.action === 'replay') return response(config, 200, { programKey, programVersion: '2.0', replay: true });
      const scope = `${activeEmail || 'mock'}:${programKey}`;
      const progress = onboardingProgress.get(scope) || { latestCompletedVersion: null, dismissedMajorVersion: null, steps: {} };
      const roleSet = new Set([effectiveRole]);
      const roleKeys = [
        ['tour.intro', ['learner', 'instructor', 'mentor', 'employer', 'org_admin', 'platform_admin', 'platform_moderator']],
        ['tour.home', ['learner', 'instructor', 'mentor', 'employer', 'org_admin', 'platform_admin', 'platform_moderator']],
        ['tour.context_switcher', ['learner', 'instructor', 'mentor', 'employer', 'org_admin', 'platform_admin', 'platform_moderator']],
        ['tour.help_center', ['learner', 'instructor', 'mentor', 'employer', 'org_admin', 'platform_admin', 'platform_moderator']],
        ['tour.account', ['learner', 'instructor', 'mentor', 'employer', 'org_admin', 'platform_admin', 'platform_moderator']],
        ['tour.learner_market_jobs', ['learner']],
        ['tour.learner_watchlists', ['learner']],
        ['tour.learner_market_reports', ['learner']],
        ['tour.learning_growth', ['learner']],
        ['tour.learner_safe_feedback', ['learner']],
        ['tour.learner_pulse_support', ['learner']],
        ['tour.learner_feedback_cases', ['learner']],
        ['tour.learner_community', ['learner']],
        ['tour.support_queue', ['instructor', 'mentor']],
        ['tour.evidence_review', ['instructor', 'mentor']],
        ['tour.shared_journals', ['instructor', 'mentor']],
        ['tour.instructor_education', ['instructor']],
        ['tour.instructor_proposals', ['instructor']],
        ['tour.mentor_yswd', ['mentor']],
        ['tour.organization_members', ['org_admin']],
        ['tour.org_education_structure', ['org_admin']],
        ['tour.org_audit_logs', ['org_admin']],
        ['tour.org_admin_cases', ['org_admin']],
        ['tour.org_admin_analytics', ['org_admin']],
        ['tour.org_education', ['org_admin']],
        ['tour.market_insights', ['employer']],
        ['tour.employer_taxonomy', ['employer']],
        ['tour.employer_education', ['employer']],
        ['tour.platform_review', ['platform_admin', 'platform_moderator']],
        ['tour.platform_orgs_users', ['platform_admin']],
        ['tour.platform_users_audit', ['platform_admin']],
        ['tour.platform_market_ops', ['platform_admin']],
        ['tour.platform_market_imports', ['platform_admin']],
        ['tour.platform_market_taxonomy', ['platform_admin']],
        ['tour.platform_exceptional', ['platform_admin']],
        ['tour.group_moderator_intro', ['group_moderator']],
        ['tour.group_moderator_queue', ['group_moderator']],
        ['tour.workflow_learner', ['learner']],
        ['tour.workflow_instructor', ['instructor', 'mentor']],
        ['tour.workflow_org_admin', ['org_admin']],
        ['tour.workflow_employer', ['employer']],
        ['tour.workflow_platform_admin', ['platform_admin']],
        ['tour.workflow_platform_mod', ['platform_moderator']],
        ['tour.workflow_group_mod', ['group_moderator']],
      ];
      // The feedback step opens an organization page, so it is part of the tour only inside an organization.
      const allKeys = roleKeys.filter(([key, roles]) => roles.some((r) => roleSet.has(r)) && (contextType === 'organization' || key !== 'tour.learner_safe_feedback')).map(([key]) => key);
      let onboardingStatus = progress.latestCompletedVersion ? 'COMPLETED' : 'IN_PROGRESS';
      if (body.action === 'start_tour' || body.action === 'pause_tour') {
        if (onboardingStatus !== 'COMPLETED') {
          const doneCount = allKeys.filter((k) => ['completed', 'skipped'].includes(progress.steps[k])).length;
          onboardingStatus = doneCount > 0 ? 'IN_PROGRESS' : 'PENDING';
        }
      } else if (body.action === 'complete_step' || body.action === 'skip_step') {
        progress.steps[body.stepKey] = body.action === 'complete_step' ? 'completed' : 'skipped';
        if (allKeys.every((key) => ['completed', 'skipped'].includes(progress.steps[key]))) {
          progress.latestCompletedVersion = '2.0';
          onboardingStatus = 'COMPLETED';
        } else {
          onboardingStatus = 'IN_PROGRESS';
        }
      } else if (body.action === 'dismiss_major_tour') {
        progress.latestCompletedVersion = '2.0';
        progress.dismissedMajorVersion = 2;
        for (const k of allKeys) progress.steps[k] ||= 'skipped';
        onboardingStatus = 'COMPLETED';
      }
      onboardingProgress.set(scope, progress);
      return response(config, 200, { programKey, programVersion: '2.0', action: body.action, onboardingStatus, ...(body.stepKey ? { stepKey: body.stepKey } : {}) });
    }
    if (path === '/onboarding/contextual-dismissals' && method === 'post') {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (body?.contextKey !== 'workspace.home') return fail(axios, config, 422, 'VALIDATION_ERROR', 'This contextual hint is not available.');
      const organizationPublicId = url.searchParams.get('orgId');
      const activeContexts = contextsForActiveUser();
      if (organizationPublicId && !activeContexts.some((context) => context.organizationPublicId === organizationPublicId)) return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Organization resource not found.');
      const scope = `${activeEmail || 'mock'}:${organizationPublicId || 'personal'}`;
      onboardingDismissals.add(`${scope}:${body.contextKey}`);
      return response(config, 200, { contextKey: body.contextKey, dismissed: true });
    }

    if (method === 'get' && /^\/profiles\/[^/]+$/u.test(path)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      const ref = decodeURIComponent(path.split('/')[2]);
      if (ref === 'mock-member-01' || ref === 'mock-user-01') {
        return response(config, 200, {
          displayName: 'Sample Learner',
          headline: 'Software Engineering Learner',
          bio: 'Hồ sơ cộng đồng mẫu (chỉ hiển thị các trường được phép công khai).',
        });
      }
      return fail(axios, config, 404, 'RESOURCE_NOT_FOUND', 'Growth resource was not found');
    }
    if (method === 'get' && /^\/orgs\/[^/]+\/shared-journals$/u.test(path)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (orgAdmin) {
        return fail(axios, config, 403, 'PRIVATE_JOURNAL_FORBIDDEN', 'Organization Admins do not have implicit access to shared learner journals.');
      }
      const targetOrgId = decodeURIComponent(path.split('/')[2]);
      if (targetOrgId === 'mock-org-01') {
        return response(config, 200, [{
          id: '101',
          consentId: '1',
          title: 'Học tập tuần 1 — Kiến trúc Backend',
          owner: { publicId: 'mock-user-01', displayName: 'Sample Learner' },
          purpose: 'mentoring',
          consentGrantedAt: '2026-12-20T00:00:00.000Z',
          organizationPublicId: targetOrgId,
        }]);
      }
      return response(config, 200, []);
    }
    if (method === 'get' && /^\/orgs\/[^/]+\/shared-journals\/[^/]+$/u.test(path)) {
      if (!authenticated) return fail(axios, config, 401, 'UNAUTHORIZED', 'Mock session is not authenticated.');
      if (orgAdmin) {
        return fail(axios, config, 403, 'PRIVATE_JOURNAL_FORBIDDEN', 'Organization Admins do not have implicit access to shared learner journals.');
      }
      const parts = path.split('/');
      const targetOrgId = decodeURIComponent(parts[2]);
      const journalId = decodeURIComponent(parts[4]);
      if (targetOrgId === 'mock-org-01' && journalId === '101') {
        return response(config, 200, {
          id: '101',
          title: 'Học tập tuần 1 — Kiến trúc Backend',
          body: 'Nội dung nhật ký mẫu được chia sẻ theo đồng ý rõ ràng (chỉ đọc).',
          owner: { publicId: 'mock-user-01', displayName: 'Sample Learner' },
          purpose: 'mentoring',
          consentGrantedAt: '2026-12-20T00:00:00.000Z',
          organizationPublicId: targetOrgId,
        });
      }
      return fail(axios, config, 403, 'PRIVATE_JOURNAL_FORBIDDEN', 'Active journal consent is required for this organization scope');
    }

    return fail(axios, config, 404, 'NOT_FOUND', 'This mock endpoint is not configured.');
  };
}
