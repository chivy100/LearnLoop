import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createGlobalErrorHandler, jsonParseErrorMapper, notFoundHandler } from '../../src/http/error-handler.js';
import { createRequestIdMiddleware } from '../../src/http/middleware/request-id.js';
import { createEducationRouter } from '../../src/modules/education/education.routes.js';
import { createAppRuntime } from '../../src/runtime/create-app-runtime.js';
import { createEducationAnalyticsService } from '../../src/modules/education/analytics.service.js';
import { createLearningSupportAggregatePort } from '../../src/modules/education/learning-support-aggregate.port.js';
import { createImprovementProposalsService } from '../../src/modules/education/proposals.service.js';
import { createYswdService } from '../../src/modules/education/yswd.service.js';
import { generateBase64UrlSigningKey32 } from '../../src/modules/identity/jwt.service.js';

// These cases are about suppression; the persistent ledger has its own MySQL test.
const openLedger = { admit: async () => ({ recorded: 0 }) };

const ORG_PUBLIC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FIXED_NOW = new Date('2026-12-22T00:00:00.000Z');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function makePulses({
  organizationId = 10,
  cohortId = 50,
  count,
  startIndex = 1,
  submittedAt = '2026-11-15 10:00:00.000',
  confidence = 4,
  difficulty = 2,
}) {
  return Array.from({ length: count }, (_, idx) => ({
    user_id: `pulse-u-${cohortId}-${startIndex + idx}`,
    organization_id: organizationId,
    cohort_id: cohortId,
    confidence_score: confidence,
    difficulty_level: difficulty,
    submitted_at: submittedAt,
  }));
}

function createInMemoryEducationStore() {
  const orgs = [{ id: 10, public_id: ORG_PUBLIC_ID, status: 'approved' }];
  const users = [
    { id: 1, status: 'active', token_version: '1' },
    { id: 2, status: 'active', token_version: '1' },
    { id: 3, status: 'active', token_version: '1' },
    { id: 4, status: 'active', token_version: '1' },
    { id: 7, status: 'active', token_version: '1' },
  ];
  const memberships = [
    { id: 101, organization_id: 10, user_id: 1, status: 'active', permission_version: '1', roles: ['org_admin'] },
    { id: 102, organization_id: 10, user_id: 2, status: 'active', permission_version: '1', roles: ['instructor'] },
    { id: 103, organization_id: 10, user_id: 3, status: 'active', permission_version: '1', roles: ['employer'] },
    { id: 107, organization_id: 10, user_id: 7, status: 'active', permission_version: '1', roles: ['org_admin'] },
    { id: 104, organization_id: 10, user_id: 4, status: 'active', permission_version: '1', roles: ['learner'] },
    { id: 105, organization_id: 10, user_id: 5, status: 'revoked', permission_version: '1', roles: ['instructor'] },
    { id: 106, organization_id: 99, user_id: 6, status: 'active', permission_version: '1', roles: ['instructor'] },
  ];
  const instructorAssignments = [
    { organization_id: 10, user_id: 2, cohort_id: 50, role_scope: 'instructor', status: 'active' },
  ];
  const programs = [{ id: 20, organization_id: 10 }];
  const cohorts = [
    { id: 50, organization_id: 10, program_id: 20, name: 'Cohort Alpha', similarity_pool_key: 'pool-alpha' },
    { id: 51, organization_id: 10, program_id: 20, name: 'Cohort Beta', similarity_pool_key: 'pool-beta' },
    { id: 52, organization_id: 10, program_id: 20, name: 'Cohort Gamma', similarity_pool_key: 'pool-alpha' },
  ];
  const learningPulses = [
    // Cohort 50: 10 distinct contributors (visible)
    ...makePulses({ cohortId: 50, count: 6, confidence: 4, difficulty: 2 }),
    ...makePulses({ cohortId: 50, count: 4, startIndex: 7, confidence: 2, difficulty: 5 }),
    // Cohort 51: 6 distinct contributors (primary suppressed, different similarity pool so Alpha stays visible)
    ...makePulses({ cohortId: 51, count: 6, confidence: 3, difficulty: 3 }),
    // Cohort 52: 12 distinct contributors (visible)
    ...makePulses({ cohortId: 52, count: 12, confidence: 5, difficulty: 1 }),
  ];
  const feedbackSubmissions = [];
  const feedbackLinkages = [];
  for (let i = 1; i <= 10; i += 1) {
    feedbackSubmissions.push({ id: i, organization_id: 10, cohort_id: 50, topic: 'SQL Joins', created_at: '2026-11-12 09:00:00.000' });
    feedbackLinkages.push({ feedback_id: i, sender_user_id: `fb-u-${i}`, linkage_status: 'active' });
  }
  const snapshots = [
    {
      id: 1,
      organization_id: 10,
      program_id: 20,
      cohort_id: 50,
      report_catalogue_code: 'COHORT_PULSE_CONFIDENCE',
      period_bucket_key: '2026-11',
      distinct_contributors_count: 10,
      suppression_state: 'visible',
      metrics_payload_json: JSON.stringify({ meanConfidence: 3.2 }),
    },
    {
      id: 2,
      organization_id: 10,
      program_id: 20,
      cohort_id: 51,
      report_catalogue_code: 'COHORT_PULSE_CONFIDENCE',
      period_bucket_key: '2026-11',
      distinct_contributors_count: 6,
      suppression_state: 'primary_suppressed',
      metrics_payload_json: null,
    },
  ];
  const proposals = [];
  const proposalUpdates = [];
  const yswdItems = [];
  const auditLogs = [];

  const auditWriter = {
    async record(entry) {
      auditLogs.push({ ...entry, tx: undefined });
    },
  };

  const dbGateway = {
    async withTransaction(fn) {
      const snapBackup = JSON.stringify(snapshots);
      const propBackup = JSON.stringify(proposals);
      const updBackup = JSON.stringify(proposalUpdates);
      const yswdBackup = JSON.stringify(yswdItems);
      const auditLen = auditLogs.length;

      const tx = {
        async execute(sql, params = []) {
          if (/user_notifications/i.test(sql)) return [/^\s*SELECT/i.test(sql) ? [] : { affectedRows: 1 }];
          if (/SELECT om\.user_id FROM org_memberships om/i.test(sql)) return [[{ user_id: 1 }]];
          if (/FROM proposal_updates pu JOIN users/i.test(sql)) return [[]];
          if (/SELECT id, display_name FROM users WHERE id IN/i.test(sql)) return [[]];
          if (/FROM aggregate_snapshots[\s\S]*id IN/i.test(sql)) return [snapshots.filter((s) => params.slice(1).map(String).includes(String(s.id)))];
          if (/FROM org_share_grants/.test(sql)) {
            return [String(params[1]) === '103' ? [{ id: 1 }] : []];
          }
          if (/FROM organizations WHERE public_id = \?/i.test(sql)) {
            return [orgs.filter((o) => o.public_id === params[0])];
          }
          if (/FROM organizations WHERE id = \?/i.test(sql)) {
            return [orgs.filter((o) => String(o.id) === String(params[0]))];
          }
          if (/FROM users WHERE id = \?/i.test(sql)) {
            return [users.filter((u) => String(u.id) === String(params[0]))];
          }
          if (/FROM org_memberships (om JOIN users u ON u.id = om.user_id\s+)?WHERE (om\.)?organization_id = \? AND (om\.)?user_id = \? AND (om\.)?status = 'active'/i.test(sql)) {
            return [
              memberships
                .filter((m) => String(m.organization_id) === String(params[0]) && String(m.user_id) === String(params[1]) && m.status === 'active')
                .map(() => ({ 1: 1 })),
            ];
          }
          if (/FROM org_memberships WHERE organization_id = \? AND user_id = \?/i.test(sql)) {
            return [
              memberships.filter(
                (m) => String(m.organization_id) === String(params[0]) && String(m.user_id) === String(params[1]),
              ),
            ];
          }
          if (/FROM membership_roles WHERE org_membership_id = \?/i.test(sql)) {
            const mem = memberships.find((m) => String(m.id) === String(params[0]));
            return [(mem?.roles ?? []).map((role_code) => ({ role_code }))];
          }
          if (/FROM instructor_assignments/i.test(sql)) {
            const [orgId, userId, ...cohortIds] = params;
            return [
              instructorAssignments.filter(
                (a) => String(a.organization_id) === String(orgId)
                  && String(a.user_id) === String(userId)
                  && a.role_scope === 'instructor'
                  && a.status === 'active'
                  && (cohortIds.length === 0 || cohortIds.map(String).includes(String(a.cohort_id))),
              ),
            ];
          }
          if (/FROM learning_pulses lp/i.test(sql)) {
            const [orgId, startIso, endIso, ...cohortIds] = params;
            const cohortSet = cohortIds.length > 0 ? new Set(cohortIds.map(String)) : null;
            return [
              learningPulses
                .filter(
                  (lp) => String(lp.organization_id) === String(orgId)
                    && lp.cohort_id !== null
                    && lp.submitted_at >= startIso
                    && lp.submitted_at < endIso
                    && (!cohortSet || cohortSet.has(String(lp.cohort_id))),
                )
                .map((lp) => {
                  const cohort = cohorts.find((c) => String(c.id) === String(lp.cohort_id));
                  return {
                    cohort_id: lp.cohort_id,
                    cohort_label: cohort?.name ?? String(lp.cohort_id),
                    similarity_pool_key: cohort?.similarity_pool_key ?? null,
                    confidence_score: lp.confidence_score,
                    difficulty_level: lp.difficulty_level,
                    user_id: lp.user_id,
                  };
                }),
            ];
          }
          if (/FROM feedback_submissions fs/i.test(sql)) {
            const [orgId, startIso, endIso, ...cohortIds] = params;
            const cohortSet = cohortIds.length > 0 ? new Set(cohortIds.map(String)) : null;
            return [
              feedbackSubmissions
                .filter(
                  (fs) => String(fs.organization_id) === String(orgId)
                    && fs.cohort_id !== null
                    && fs.created_at >= startIso
                    && fs.created_at < endIso
                    && (!cohortSet || cohortSet.has(String(fs.cohort_id))),
                )
                .flatMap((fs) => {
                  const link = feedbackLinkages.find(
                    (l) => String(l.feedback_id) === String(fs.id)
                      && l.linkage_status === 'active'
                      && l.sender_user_id !== null,
                  );
                  if (!link) return [];
                  const cohort = cohorts.find((c) => String(c.id) === String(fs.cohort_id));
                  return [{
                    cohort_id: fs.cohort_id,
                    cohort_label: cohort?.name ?? String(fs.cohort_id),
                    similarity_pool_key: cohort?.similarity_pool_key ?? null,
                    topic: fs.topic,
                    sender_ref: link.sender_user_id,
                  }];
                }),
            ];
          }
          if (/FROM cohorts WHERE organization_id = \? AND id = \?/i.test(sql) || /FROM cohorts WHERE id = \? AND organization_id = \?/i.test(sql)) {
            const isOrgFirst = /organization_id = \? AND id = \?/i.test(sql);
            const orgId = isOrgFirst ? params[0] : params[1];
            const cohortId = isOrgFirst ? params[1] : params[0];
            return [cohorts.filter((c) => String(c.organization_id) === String(orgId) && String(c.id) === String(cohortId))];
          }
          if (/FROM programs WHERE organization_id = \? AND id = \?/i.test(sql)) {
            return [programs.filter((p) => String(p.organization_id) === String(params[0]) && String(p.id) === String(params[1]))];
          }
          if (/INSERT INTO aggregate_snapshots/i.test(sql)) {
            const id = snapshots.length + 1;
            snapshots.push({
              id,
              organization_id: params[0],
              program_id: params[1],
              cohort_id: params[2],
              report_catalogue_code: params[3],
              period_bucket_key: params[4],
              distinct_contributors_count: params[5],
              suppression_state: params[6],
              metrics_payload_json: params[7],
            });
            return [{ insertId: id }];
          }
          if (/FROM aggregate_snapshots/i.test(sql)) {
            return [snapshots.filter((s) => String(s.id) === String(params[0]) && String(s.organization_id) === String(params[1]))];
          }
          if (/INSERT INTO improvement_proposals/i.test(sql)) {
            const id = proposals.length + 1;
            proposals.push({
              id,
              organization_id: params[0],
              cohort_id: params[1],
              aggregate_snapshot_id: params[2],
              owner_user_id: params[3],
              title: params[4],
              problem_summary: params[5],
              evidence_summary: params[6],
              created_by_user_id: params[7],
              status: 'draft',
              decision_reason: null,
              implementation_note: null,
              outcome_summary: null,
              created_at: FIXED_NOW.toISOString(),
              updated_at: FIXED_NOW.toISOString(),
            });
            return [{ insertId: id }];
          }
          if (/INSERT INTO proposal_updates/i.test(sql)) {
            const id = proposalUpdates.length + 1;
            proposalUpdates.push({ id, params });
            return [{ insertId: id }];
          }
          if (/UPDATE improvement_proposals/i.test(sql)) {
            const row = proposals.find((p) => String(p.id) === String(params[6]) && String(p.organization_id) === String(params[7]));
            if (row) {
              row.status = params[0];
              row.aggregate_snapshot_id = params[1];
              row.owner_user_id = params[2];
              row.decision_reason = params[3];
              row.implementation_note = params[4];
              row.outcome_summary = params[5];
              row.updated_at = FIXED_NOW.toISOString();
            }
            return [{ affectedRows: row ? 1 : 0 }];
          }
          if (/FROM improvement_proposals/i.test(sql)) {
            if (/WHERE id = \? AND organization_id = \?/i.test(sql)) {
              return [proposals.filter((p) => String(p.id) === String(params[0]) && String(p.organization_id) === String(params[1]))];
            }
            return [proposals.filter((p) => String(p.organization_id) === String(params[0]))];
          }
          if (/INSERT INTO you_said_we_did_items/i.test(sql)) {
            const id = yswdItems.length + 1;
            yswdItems.push({
              id,
              organization_id: params[0],
              cohort_id: params[1],
              improvement_proposal_id: params[2],
              summary_headline: params[3],
              status: params[4],
              action_or_reason: params[5],
              published_by_user_id: params[6],
              updated_by_user_id: params[7],
              published_at: FIXED_NOW.toISOString(),
              updated_at: FIXED_NOW.toISOString(),
            });
            return [{ insertId: id }];
          }
          if (/UPDATE you_said_we_did_items/i.test(sql)) {
            const row = yswdItems.find((i) => String(i.id) === String(params[6]) && String(i.organization_id) === String(params[7]));
            if (row) {
              row.cohort_id = params[0];
              row.improvement_proposal_id = params[1];
              row.summary_headline = params[2];
              row.status = params[3];
              row.action_or_reason = params[4];
              row.updated_by_user_id = params[5];
              row.updated_at = FIXED_NOW.toISOString();
            }
            return [{ affectedRows: row ? 1 : 0 }];
          }
          if (/FROM you_said_we_did_items/i.test(sql)) {
            if (/WHERE id = \? AND organization_id = \?/i.test(sql)) {
              return [yswdItems.filter((i) => String(i.id) === String(params[0]) && String(i.organization_id) === String(params[1]))];
            }
            return [yswdItems.filter((i) => String(i.organization_id) === String(params[0]))];
          }
          throw new Error(`Unexpected SQL in Express HTTP test store: ${sql}`);
        },
      };

      try {
        return await fn(tx);
      } catch (err) {
        snapshots.length = 0;
        snapshots.push(...JSON.parse(snapBackup));
        proposals.length = 0;
        proposals.push(...JSON.parse(propBackup));
        proposalUpdates.length = 0;
        proposalUpdates.push(...JSON.parse(updBackup));
        yswdItems.length = 0;
        yswdItems.push(...JSON.parse(yswdBackup));
        auditLogs.length = auditLen;
        throw err;
      }
    },
  };

  return { dbGateway, auditWriter, snapshots, proposals, yswdItems, auditLogs };
}

function createSilentLogger() {
  return {
    debug() {},
    info() {},
    warn() {},
    error() {},
  };
}

function startEducationTestApp(store) {
  const app = express();
  app.use(createRequestIdMiddleware({ trustProxy: false }));
  app.use(express.json());
  app.use(jsonParseErrorMapper);

  const mockAuthenticate = (req, _res, next) => {
    const userId = req.headers['x-test-user-id'];
    if (!userId) {
      return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' }));
    }
    req.auth = { userId: String(userId), tokenVersion: '1' };
    return next();
  };

  const learningSupportAggregatePort = createLearningSupportAggregatePort({ AppError });
  const analyticsService = createEducationAnalyticsService({
    queryLedger: openLedger,
    dbGateway: store.dbGateway,
    auditWriter: store.auditWriter,
    learningSupportAggregatePort,
    now: () => FIXED_NOW,
    AppError,
  });
  const proposalsService = createImprovementProposalsService({
    dbGateway: store.dbGateway,
    auditWriter: store.auditWriter,
    AppError,
  });
  const yswdService = createYswdService({
    dbGateway: store.dbGateway,
    auditWriter: store.auditWriter,
    AppError,
  });

  const educationRouter = createEducationRouter({
    analyticsService,
    proposalsService,
    yswdService,
    authenticateMiddleware: mockAuthenticate,
    rateLimiter: null,
    now: () => FIXED_NOW,
  });

  app.use('/api/v1/orgs', educationRouter);
  app.use(notFoundHandler);
  app.use(createGlobalErrorHandler({ logger: createSilentLogger() }));

  return app;
}

function rawHttpRequest({ port, method, path, headers = {}, body = undefined }) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(body, 'utf8');
    const reqHeaders = { ...headers, Connection: 'close' };
    if (payload !== null && reqHeaders['Content-Length'] === undefined && reqHeaders['content-length'] === undefined) {
      reqHeaders['Content-Length'] = String(payload.length);
    }
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function listenOnEphemeral(app, t) {
  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
  });
  const addr = server.address();
  return { server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` };
}

test('Express 5 HTTP runtime covers all 10 routes end-to-end with zero live MySQL', async (t) => {
  const store = createInMemoryEducationStore();
  const app = startEducationTestApp(store);
  const { port, baseUrl } = await listenOnEphemeral(app, t);

  const reqJson = async (method, path, { userId = '1', body = undefined } = {}) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'x-test-user-id': userId,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        Connection: 'close',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, headers: res.headers, json };
  };

  // --- GET /education/reports ---
  const reportRes = await reqJson(
    'GET',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/education/reports?reportCode=COHORT_PULSE_CONFIDENCE&periodBucket=2026-11`,
    { userId: '1' },
  );
  assert.equal(reportRes.status, 200);
  assert.match(reportRes.json.meta.requestId, UUID_RE);
  assert.equal(reportRes.json.meta.timestampUtc, FIXED_NOW.toISOString());
  const alphaCell = reportRes.json.data.cells.find((c) => c.id === '50');
  const betaCell = reportRes.json.data.cells.find((c) => c.id === '51');
  const gammaCell = reportRes.json.data.cells.find((c) => c.id === '52');
  assert.equal(alphaCell.status, 'AVAILABLE');
  assert.equal(alphaCell.distinctContributorsCount, 10);
  assert.equal(alphaCell.value, 3.2);
  assert.equal(betaCell.status, 'INSUFFICIENT_DATA');
  assert.equal(betaCell.suppression, 'primary');
  assert.equal(betaCell.value, null);
  assert.equal(betaCell.distinctContributorsCount, null);
  assert.equal(gammaCell.status, 'AVAILABLE');
  assert.equal(gammaCell.distinctContributorsCount, 12);

  // Employer receives filtered comparable metrics only
  const empReportRes = await reqJson(
    'GET',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/education/reports?reportCode=ORG_COMPARABLE_COHORT_PULSE&periodBucket=2026-11`,
    { userId: '3' },
  );
  assert.equal(empReportRes.status, 200);
  assert.equal(empReportRes.json.data.meta.roleScope, 'employer');
  // Comparable classes arrive pooled, without class ids or class names.
  assert.equal(empReportRes.json.data.cells.some((c) => c.id === '50' || /Cohort/.test(c.label)), false);
  assert.equal(/alpha/i.test(JSON.stringify(empReportRes.json.data)), false);
  const empAlpha = empReportRes.json.data.cells.find((c) => c.status === 'AVAILABLE');
  assert.deepEqual(Object.keys(empAlpha.metrics).sort(), ['cohortPoolLabel', 'difficultyRate', 'meanConfidence']);

  // Invalid UUID -> 404 RESOURCE_NOT_FOUND
  const badOrgRes = await reqJson(
    'GET',
    '/api/v1/orgs/not-a-uuid/education/reports?reportCode=COHORT_PULSE_CONFIDENCE&periodBucket=2026-11',
    { userId: '1' },
  );
  assert.equal(badOrgRes.status, 404);
  assert.equal(badOrgRes.json.error.code, 'RESOURCE_NOT_FOUND');

  // Custom dateFrom -> 422 CUSTOM_DATE_RANGE_FORBIDDEN
  const customDateRes = await reqJson(
    'GET',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/education/reports?reportCode=COHORT_PULSE_CONFIDENCE&dateFrom=2026-11-01&dateTo=2026-11-15`,
    { userId: '1' },
  );
  assert.equal(customDateRes.status, 422);
  assert.equal(customDateRes.json.error.code, 'CUSTOM_DATE_RANGE_FORBIDDEN');

  // --- GET /education/topics ---
  const topicsRes = await reqJson(
    'GET',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/education/topics?periodBucket=2026-11&cohortId=50`,
    { userId: '2' },
  );
  assert.equal(topicsRes.status, 200);
  assert.equal(topicsRes.json.data.cells.length, 1);
  assert.equal(topicsRes.json.data.cells[0].label, 'SQL Joins');
  assert.equal(topicsRes.json.data.cells[0].distinctContributorsCount, 10);

  const empTopicsRes = await reqJson(
    'GET',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/education/topics?periodBucket=2026-11`,
    { userId: '3' },
  );
  assert.equal(empTopicsRes.status, 403);
  assert.equal(empTopicsRes.json.error.code, 'FORBIDDEN');

  // --- POST /education/snapshots ---
  const snapRes = await reqJson(
    'POST',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/education/snapshots`,
    {
      userId: '2',
      body: {
        reportCode: 'COHORT_PULSE_CONFIDENCE',
        periodBucket: '2026-11',
        programId: 20,
        cohortId: 50,
      },
    },
  );
  assert.equal(snapRes.status, 201);
  assert.equal(snapRes.json.data.suppressionState, 'visible');
  assert.equal(snapRes.json.data.distinctContributorsCount, 10);
  assert.equal(snapRes.json.data.metricsPayload.meanConfidence, 3.2);

  // Forged contributorIds -> 422 VALIDATION_ERROR
  const forgedSnapRes = await reqJson(
    'POST',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/education/snapshots`,
    {
      userId: '2',
      body: {
        reportCode: 'COHORT_PULSE_CONFIDENCE',
        periodBucket: '2026-11',
        cohortId: 50,
        contributorIds: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9', 'u10'],
      },
    },
  );
  assert.equal(forgedSnapRes.status, 422);
  assert.equal(forgedSnapRes.json.error.code, 'VALIDATION_ERROR');

  // Employer -> 403 FORBIDDEN
  const empSnapRes = await reqJson(
    'POST',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/education/snapshots`,
    {
      userId: '3',
      body: {
        reportCode: 'ORG_COMPARABLE_COHORT_PULSE',
        periodBucket: '2026-11',
      },
    },
  );
  assert.equal(empSnapRes.status, 403);
  assert.equal(empSnapRes.json.error.code, 'FORBIDDEN');

  // Missing Content-Type with non-empty JSON body -> 400 INVALID_CONTENT_TYPE
  const noCtRes = await rawHttpRequest({
    port,
    method: 'POST',
    path: `/api/v1/orgs/${ORG_PUBLIC_ID}/education/snapshots`,
    headers: { 'x-test-user-id': '1' },
    body: JSON.stringify({ reportCode: 'COHORT_PULSE_CONFIDENCE', periodBucket: '2026-11', cohortId: 50 }),
  });
  assert.equal(noCtRes.status, 400);
  assert.equal(noCtRes.json.error.code, 'INVALID_CONTENT_TYPE');

  // --- GET / POST / PATCH /improvement-proposals ---
  const createPropRes = await reqJson(
    'POST',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals`,
    {
      userId: '2',
      body: {
        cohortId: 50,
        snapshotId: 1,
        title: 'Add SQL join walkthrough',
        problemSummary: 'Learners flagged join difficulty.',
        evidenceSummary: 'Visible cohort snapshot >= 10 contributors.',
      },
    },
  );
  assert.equal(createPropRes.status, 201);
  assert.equal(createPropRes.json.data.status, 'draft');
  const proposalId = createPropRes.json.data.id;

  const listPropRes = await reqJson(
    'GET',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals`,
    { userId: '3' },
  );
  assert.equal(listPropRes.status, 403);
  assert.equal((await reqJson('GET', `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals`, { userId: '1' })).json.data.length, 1);

  const getPropRes = await reqJson(
    'GET',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals/${proposalId}`,
    { userId: '1' },
  );
  assert.equal(getPropRes.status, 200);
  assert.equal(getPropRes.json.data.id, proposalId);

  const reviewPropRes = await reqJson(
    'PATCH',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals/${proposalId}`,
    { userId: '1', body: { status: 'under_review' } },
  );
  assert.equal(reviewPropRes.status, 200);
  assert.equal(reviewPropRes.json.data.status, 'under_review');

  // Invalid ownerUserId -> 422 VALIDATION_ERROR
  const badOwnerRes = await reqJson(
    'PATCH',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals/${proposalId}`,
    { userId: '7', body: { status: 'approved', ownerUserId: 5 } },
  );
  assert.equal(badOwnerRes.status, 422);
  assert.equal(badOwnerRes.json.error.code, 'VALIDATION_ERROR');

  // Suppressed cohort snapshot link -> 422 SUPPRESSED_COHORT_CANNOT_LINK
  const suppressedLinkRes = await reqJson(
    'POST',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals`,
    {
      userId: '1',
      body: {
        cohortId: 51,
        snapshotId: 2,
        title: 'Should fail',
        problemSummary: 'Suppressed snapshot',
        evidenceSummary: 'Insufficient N',
      },
    },
  );
  assert.equal(suppressedLinkRes.status, 422);
  assert.equal(suppressedLinkRes.json.error.code, 'SUPPRESSED_COHORT_CANNOT_LINK');

  // Employer denied POST and PATCH -> 403 FORBIDDEN
  const empCreatePropRes = await reqJson(
    'POST',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals`,
    { userId: '3', body: { title: 'No', problemSummary: 'P', evidenceSummary: 'E' } },
  );
  assert.equal(empCreatePropRes.status, 403);
  assert.equal(empCreatePropRes.json.error.code, 'FORBIDDEN');

  const empPatchPropRes = await reqJson(
    'PATCH',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals/${proposalId}`,
    { userId: '3', body: { status: 'approved', ownerUserId: 2 } },
  );
  assert.equal(empPatchPropRes.status, 403);
  assert.equal(empPatchPropRes.json.error.code, 'FORBIDDEN');

  // --- GET / POST / PATCH /you-said-we-did ---
  const createYswdRes = await reqJson(
    'POST',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/you-said-we-did`,
    {
      userId: '2',
      body: {
        cohortId: 50,
        improvementProposalId: proposalId,
        summaryHeadline: 'Clearer SQL join examples',
        status: 'received',
      },
    },
  );
  assert.equal(createYswdRes.status, 201);
  assert.equal(createYswdRes.json.data.status, 'received');
  const yswdItemId = createYswdRes.json.data.id;

  // Non-PII DTO check over HTTP as learner
  const listYswdRes = await reqJson(
    'GET',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/you-said-we-did`,
    { userId: '4' },
  );
  assert.equal(listYswdRes.status, 200);
  assert.equal(listYswdRes.json.data.length, 1);
  const yswdDto = listYswdRes.json.data[0];
  assert.equal('published_by_user_id' in yswdDto, false);
  assert.equal('updated_by_user_id' in yswdDto, false);
  assert.equal('publishedByUserId' in yswdDto, false);
  assert.equal('updatedByUserId' in yswdDto, false);

  // "Done" is refused while the linked proposal is still waiting for approval.
  const earlyRes = await reqJson('PATCH', `/api/v1/orgs/${ORG_PUBLIC_ID}/you-said-we-did/${yswdItemId}`, { userId: '2', body: { status: 'action_taken', actionOrReason: 'Too early.' } });
  assert.equal(earlyRes.status, 409);
  assert.equal(earlyRes.json.error.code, 'PROPOSAL_NOT_IMPLEMENTED');

  // PATCH update status -> 200
  const patchYswdRes = await reqJson(
    'PATCH',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/you-said-we-did/${yswdItemId}`,
    {
      userId: '2',
      body: {
        status: 'under_review',
        actionOrReason: 'Drafting annotated SQL join diagrams.',
      },
    },
  );
  assert.equal(patchYswdRes.status, 200);
  assert.equal(patchYswdRes.json.data.status, 'under_review');

  // regression over HTTP: cohortId: null vs cohort-scoped proposal -> 422 VALIDATION_ERROR
  const mismatchCreateRes = await reqJson(
    'POST',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/you-said-we-did`,
    {
      userId: '1',
      body: {
        cohortId: null,
        improvementProposalId: proposalId,
        summaryHeadline: 'Should fail org-wide vs cohort proposal',
        status: 'received',
      },
    },
  );
  assert.equal(mismatchCreateRes.status, 422);
  assert.equal(mismatchCreateRes.json.error.code, 'VALIDATION_ERROR');

  const mismatchPatchRes = await reqJson(
    'PATCH',
    `/api/v1/orgs/${ORG_PUBLIC_ID}/you-said-we-did/${yswdItemId}`,
    {
      userId: '1',
      body: { cohortId: null },
    },
  );
  assert.equal(mismatchPatchRes.status, 422);
  assert.equal(mismatchPatchRes.json.error.code, 'VALIDATION_ERROR');
});

test('createOrgAssignmentRuntime composes education router cleanly with lazy DbGateway (no MySQL connection)', async (t) => {
  const runtime = createAppRuntime({
    config: {
      APP_ENV: 'test',
      TRUST_PROXY: false,
      COOKIE_SECURE: false,
      CORS_ALLOWED_ORIGINS: ['http://127.0.0.1:5173'],
      MAIL_TRANSPORT_MODE: 'disabled',
      MYSQL_HOST: '127.0.0.1',
      MYSQL_PORT: 3306,
      MYSQL_TLS_SERVER_NAME: 'localhost',
      MYSQL_SSL_CA: null,
      MYSQL_USER: 'test_user',
      MYSQL_PASSWORD: 'test_password',
      MYSQL_DATABASE: 'learnloop_test',
      MYSQL_CONNECTION_LIMIT: 2,
      JSON_BODY_LIMIT_BYTES: 1024 * 1024,
      JWT_ISSUER: 'learnloop-api',
      JWT_AUDIENCE: 'learnloop-api-v1',
      ACCESS_JWT_TTL_SECONDS: 900,
      JWT_CLOCK_TOLERANCE_SECONDS: 15,
      JWT_KEY_ID: 'test-key-1',
      JWT_SIGNING_SECRET: generateBase64UrlSigningKey32(),
      JWT_PREVIOUS_KEY_ID: undefined,
      JWT_PREVIOUS_SIGNING_SECRET: undefined,
      JWT_PREVIOUS_KEY_VALID_UNTIL_MS: undefined,
      JWT_PREVIOUS_KEY_VALID_UNTIL: undefined,
    },
    logger: createSilentLogger(),
    now: () => FIXED_NOW,
  });
  t.after(async () => {
    await runtime.close();
  });

  assert.equal(typeof runtime.registerPreBodyMiddleware, 'function');
  assert.equal(typeof runtime.registerRoutes, 'function');
  assert.equal(typeof runtime.close, 'function');

  const app = express();
  app.use(createRequestIdMiddleware({ trustProxy: false }));
  runtime.registerPreBodyMiddleware(app);
  app.use(express.json());
  runtime.registerRoutes(app);
  app.use(notFoundHandler);
  app.use(createGlobalErrorHandler({ logger: createSilentLogger() }));

  // Confirm unauthenticated probe on education endpoint fails closed at auth middleware (401)
  // without opening any MySQL connection.
  const { baseUrl } = await listenOnEphemeral(app, t);
  const res = await fetch(`${baseUrl}/api/v1/orgs/${ORG_PUBLIC_ID}/education/reports`, {
    headers: { Connection: 'close' },
  });
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.error.code, 'UNAUTHORIZED');
});
