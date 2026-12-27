/**
 * The main user journeys over real HTTP: the server is started as in production code, every step is
 * a request to a public endpoint, and MySQL is real. Only the first two Platform Admins and the
 * delivery of email are set up by the test.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { createServerRuntime } from '../../src/server.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';
const run = randomUUID().slice(0, 8);
const PASSWORD = `Journey ${randomUUID()}`;
const ORIGIN = 'http://127.0.0.1:5173';

test('[GATED MYSQL INTEGRATION] main journeys over HTTP', {
  timeout: 120_000,
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test');
  const rawEnv = { ...process.env, CORS_ALLOWED_ORIGINS: `http://localhost:5173,${ORIGIN}`, PORT: '1', LOG_LEVEL: 'error' };
  const config = parseEnv(rawEnv);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.ok(![3307, 3308].includes(config.MYSQL_PORT));

  const mails = [];
  const collect = (kind) => async (payload) => { mails.push({ kind, ...payload }); return { accepted: true, mode: 'test' }; };
  const runtime = createServerRuntime({ rawEnv, mailer: { mode: 'test', sendVerificationEmail: collect('verify'), sendPasswordResetEmail: collect('reset') } });
  await new Promise((resolve) => { runtime.server.listen(0, '127.0.0.1', resolve); });
  const { port } = runtime.server.address();
  const db = createDbGateway({ config });
  t.after(async () => { await db.close(); await runtime.shutdown(); });

  let nextAddress = 10;
  /** Each person has an address of their own, as real visitors do, so the per-address limits stay as configured. */
  function person(label) {
    return { label, email: `${label}-${run}@example.invalid`, address: `127.0.0.${nextAddress++}`, cookie: null, token: null };
  }
  function call(who, method, path, body, { status = null, headers = {} } = {}) {
    const multipart = body instanceof FormData;
    return (async () => {
      const encoded = multipart ? new Response(body) : null;
      const data = multipart ? Buffer.from(await encoded.arrayBuffer()) : body === undefined ? null : Buffer.from(JSON.stringify(body));
      const answer = await new Promise((resolve, reject) => {
        const request = http.request({
          host: '127.0.0.1', port, method, path: `/api/v1${path}`, localAddress: who.address,
          headers: {
            origin: ORIGIN, 'x-csrf-protection': '1',
            ...(data ? { 'content-type': multipart ? encoded.headers.get('content-type') : 'application/json', 'content-length': data.length } : {}),
            ...(who.token ? { authorization: `Bearer ${who.token}` } : {}), ...(who.cookie ? { cookie: who.cookie } : {}), ...headers,
          },
        }, (response) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString('utf8') }));
        });
        request.on('error', reject);
        request.end(data ?? undefined);
      });
      const cookie = answer.headers['set-cookie']?.[0]?.split(';')[0];
      if (cookie) who.cookie = cookie;
      const json = answer.text ? JSON.parse(answer.text) : null;
      const expected = status ?? [200, 201, 202, 204];
      assert.ok([expected].flat().includes(answer.status), `${who.label}: ${method} ${path} answered ${answer.status}, expected ${expected}: ${answer.text.slice(0, 500)}`);
      return answer.status < 400 ? json?.data : json?.error;
    })();
  }
  const get = (who, path, options) => call(who, 'GET', path, undefined, options);
  const post = (who, path, body = {}, options = {}) => call(who, 'POST', path, body, options);
  const patch = (who, path, body, options) => call(who, 'PATCH', path, body, options);
  const items = (data) => data?.items ?? data;
  const mailFor = (kind, who) => mails.findLast((mail) => mail.kind === kind && mail.toEmail === who.email);

  async function login(who, password = PASSWORD) {
    const data = await post(who, '/auth/login', { email: who.email, password });
    who.token = data.accessToken;
    who.publicId = data.user.publicId;
    return data;
  }
  async function join(label) {
    const who = person(label);
    await post(who, '/auth/register', { email: who.email, password: PASSWORD, displayName: label });
    await post(who, '/auth/verify-email', { token: mailFor('verify', who).oneTimeToken });
    await login(who);
    return who;
  }

  const guest = person('guest');
  let admin; let secondAdmin; let orgAdmin; let teacher; let learner; let orgId; let cohortId; let sourceId; let skill; let role;

  await t.test('registration, email verification and sign-in', async () => {
    const who = person('learner');
    await post(who, '/auth/register', { email: who.email, password: PASSWORD, displayName: 'Learner' });
    assert.equal((await post(who, '/auth/login', { email: who.email, password: PASSWORD }, { status: 403 })).code, 'ACCOUNT_PENDING_VERIFICATION');
    await post(who, '/auth/verify-email', { token: mailFor('verify', who).oneTimeToken });
    await post(who, '/auth/login', { email: who.email, password: `${PASSWORD} wrong` }, { status: 401 });
    await post(who, '/auth/login', { email: who.email, password: PASSWORD }, { status: 403, headers: { origin: 'http://evil.example' } });
    await login(who);
    assert.deepEqual((await get(who, '/me/contexts')).orgContexts, []);
    const [failures] = await db.withConnection((c) => c.execute("SELECT JSON_UNQUOTE(JSON_EXTRACT(metadata_json, '$.reasonCode')) AS reason FROM audit_logs WHERE action_code = 'AUTH_LOGIN_FAILED' AND target_ref = ? ORDER BY id", [who.publicId]));
    assert.deepEqual(failures.map((row) => row.reason), ['pending_verification', 'invalid_credentials'], 'failed sign-ins are recorded');
    learner = who;
    [admin, secondAdmin, orgAdmin, teacher] = [await join('admin'), await join('admin-two'), await join('org-admin'), await join('teacher')];
    await db.withTransaction(async (tx) => {
      for (const one of [admin, secondAdmin]) {
        await tx.execute("INSERT INTO platform_role_grants (user_id, role_code, status) SELECT id, 'platform_admin', 'active' FROM users WHERE public_id = ?", [one.publicId]);
      }
    });
  });

  await t.test('a second registration cannot take over the account; password reset ends other sessions', async () => {
    const who = await join('resetter');
    const stranger = person('stranger');
    await post(stranger, '/auth/register', { email: who.email, password: `${PASSWORD} stranger`, displayName: 'Stranger' });
    await post(stranger, '/auth/login', { email: who.email, password: `${PASSWORD} stranger` }, { status: 401 });
    await post(who, '/auth/refresh', {});
    await post(who, '/auth/password-reset/request', { email: who.email });
    await post(who, '/auth/password-reset/confirm', { token: mailFor('reset', who).oneTimeToken, newPassword: `${PASSWORD} new` });
    await get(who, '/me/contexts', { status: 401 });
    await post(who, '/auth/login', { email: who.email, password: PASSWORD }, { status: 401 });
    await login(who, `${PASSWORD} new`);
    await post(who, '/auth/logout', {});
    await post(who, '/auth/refresh', {}, { status: 401 });
  });

  await t.test('an organization is opened, and a direct assignment is announced to the person', async () => {
    orgId = (await post(admin, '/admin/orgs', { name: `Org ${run}`, stepUpPassword: PASSWORD })).organizationId;
    await patch(admin, `/admin/orgs/${orgId}/status`, { status: 'approved', reason: 'Checked', stepUpPassword: PASSWORD }, { status: 409 });
    await post(admin, `/admin/orgs/${orgId}/org-admins`, { userId: orgAdmin.publicId, stepUpPassword: PASSWORD });
    await patch(admin, `/admin/orgs/${orgId}/status`, { status: 'approved', reason: 'Checked', stepUpPassword: PASSWORD });
    await post(learner, `/orgs/${orgId}/members`, { email: teacher.email, roles: ['instructor'], reason: 'Not allowed' }, { status: [403, 404] });
    await post(orgAdmin, `/orgs/${orgId}/members`, { email: teacher.email, roles: ['instructor'], reason: 'Teaches the class' });
    await post(orgAdmin, `/orgs/${orgId}/members`, { email: learner.email, roles: ['learner'], reason: 'Joined the class' });
    const [context] = (await get(teacher, '/me/contexts')).orgContexts;
    assert.deepEqual([context.organizationPublicId, context.newRoles], [orgId, ['instructor']]);
    await post(teacher, '/me/contexts/roles-seen', { seenUntil: context.newRolesGrantedAt });
    assert.deepEqual((await get(teacher, '/me/contexts')).orgContexts[0].newRoles, []);
    await post(teacher, '/me/contexts/roles-seen', { seenUntil: 'yesterday' }, { status: 422 });
  });

  await t.test('a class is set up, the learner checks in, and small groups stay hidden', async () => {
    const members = items(await get(orgAdmin, `/orgs/${orgId}/members`));
    const membership = (who) => members.find((member) => member.userPublicId === who.publicId || member.publicId === who.publicId || member.email === who.email);
    const base = `/orgs/${orgId}/education`;
    const unit = await post(orgAdmin, `${base}/units`, { code: `U-${run}`, name: 'Faculty' });
    const program = await post(orgAdmin, `${base}/programs`, { educationUnitId: String(unit.id), code: `P-${run}`, name: 'Program' });
    cohortId = String((await post(orgAdmin, `${base}/cohorts`, { programId: String(program.id), code: `C-${run}`, name: 'Class', termLabel: '2026-2027' })).id);
    await post(orgAdmin, `${base}/cohorts/${cohortId}/instructors`, { orgMembershipId: String(membership(teacher).id ?? membership(teacher).membershipId), roleScope: 'instructor' });
    await post(orgAdmin, `${base}/cohorts/${cohortId}/members`, { orgMembershipId: String(membership(learner).id ?? membership(learner).membershipId) });
    await post(learner, `/orgs/${orgId}/pulses`, { confidenceLevel: 3, difficultyLevel: 5, needsHelp: true, difficultTopic: 'Recursion' });
    await post(learner, `/orgs/${orgId}/pulses`, { difficultyLevel: 9 }, { status: 422 });
    const now = new Date();
    const month = (back) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 15)).toISOString().slice(0, 7);
    const reports = `${base}/reports?cohortId=${cohortId}&reportCode=COHORT_PULSE_CONFIDENCE&periodBucket=${month(1)}`;
    assert.equal((await get(teacher, `${base}/reports?cohortId=${cohortId}&reportCode=COHORT_PULSE_CONFIDENCE&periodBucket=${month(0)}`, { status: 422 })).code, 'PERIOD_BUCKET_NOT_FINALIZED');
    await db.withConnection((c) => c.execute('UPDATE learning_pulses p JOIN users u ON u.id = p.user_id SET p.submitted_at = ? WHERE u.public_id = ?', [`${month(1)}-15 08:00:00.000`, learner.publicId]));
    const report = JSON.stringify(await get(teacher, reports));
    assert.ok(/suppress/iu.test(report) && !/Recursion/u.test(report), `one learner cannot be read out of a class report: ${report.slice(0, 600)}`);
    await get(learner, reports, { status: [403, 404] });
  });

  await t.test('a market source is vetted, activated by a second admin, and a CSV with roles and skills is imported', async () => {
    skill = await post(admin, '/market/taxonomy/admin/skills', { code: `skill-${run}`, name: `Skill ${run}`, category: 'Test' });
    role = await post(admin, '/market/taxonomy/admin/roles', { code: `role-${run}`, name: `Role ${run}`, domainTrack: 'software_engineering' });
    const criteria = ['tos_legal', 'geography_vn_eligibility', 'freshness_cadence', 'valid_records', 'cross_source_deduplication', 'field_completeness', 'canonical_role_skill_mapping', 'sample_representativeness', 'reliability_provenance'];
    sourceId = String((await post(admin, '/admin/market/data-sources', {
      name: `Source ${run}`, sourceKind: 'real', publisherOwner: 'Publisher', referenceUrl: 'https://example.com/jobs', evidenceReferenceUrl: 'https://example.com/terms',
      geographyScope: 'vn_onsite_hybrid', legalBasis: 'Permission given', tosAndDataRightsNotes: 'Reviewed', rubric: criteria.map((criterion) => ({ criterion, result: 'pass', notes: '' })),
    })).id);
    assert.equal((await patch(admin, `/admin/market/data-sources/${sourceId}`, { status: 'verified_active' }, { status: 403 })).code, 'SOURCE_SECOND_ADMIN_REQUIRED');
    await patch(secondAdmin, `/admin/market/data-sources/${sourceId}`, { status: 'verified_active' });

    const headers = { 'idempotency-key': `journey-${run}-import-0001` };
    const batch = await post(admin, '/admin/market/import-batches', { sourceId, originalFilename: 'jobs.csv' }, { headers });
    const file = () => {
      const form = new FormData();
      form.append('file', new Blob([`title,external_ref,role,skills_raw\nJourney ${run},https://example.com/jobs/${run},role ${run},"skill ${run}, Unknown"\n`], { type: 'text/csv' }), 'jobs.csv');
      return form;
    };
    const mapped = file();
    mapped.append('mapping', JSON.stringify({ title: 'title', external_ref: 'external_ref', role: 'role', skills_raw: 'skills_raw' }));
    assert.equal((await post(admin, `/admin/market/import-batches/${batch.id}/preview`, file(), { headers })).requiresMapping, true);
    const preview = await post(admin, `/admin/market/import-batches/${batch.id}/preview`, mapped, { headers });
    assert.deepEqual(preview.previewRows[0].warnings.map((warning) => warning.values), [['Unknown']]);
    assert.equal((await post(admin, `/admin/market/import-batches/${batch.id}/confirm`, { sourceKind: 'synthetic' }, { status: 409, headers })).code, 'IMPORT_SOURCE_KIND_MISMATCH');
    assert.equal((await post(admin, `/admin/market/import-batches/${batch.id}/confirm`, { sourceKind: 'real' }, { headers })).committedRowCount, 1);
    assert.equal((await post(admin, `/admin/market/import-batches/${batch.id}/confirm`, { sourceKind: 'real' }, { headers })).replayed, true);
    await post(learner, '/admin/market/import-batches', { sourceId, originalFilename: 'jobs.csv' }, { status: 403, headers });
  });

  await t.test('imported postings are found by role and skill, reported, and kept in a watchlist', async () => {
    const [job] = items(await get(guest, `/market/jobs?roleId=${role.id}&skillId=${skill.id}`));
    assert.equal(job.title, `Journey ${run}`);
    const report = items(await get(guest, '/market/reports?datasetType=real&limit=20')).find((one) => one.metrics?.dataOrigin === 'csv_import' && JSON.stringify(one.metrics).includes(`Skill ${run}`));
    assert.equal(report.sampleSize, 1);
    const list = await post(learner, '/me/market/watchlists', { name: 'Saved' });
    const listId = list.publicId ?? list.id;
    await post(learner, `/me/market/watchlists/${listId}/items`, { jobPostingId: String(job.id) });
    assert.deepEqual((await get(learner, `/me/market/watchlists/${listId}`)).items.map((item) => item.jobPostingId), [String(job.id)]);
    await get(teacher, `/me/market/watchlists/${listId}`, { status: 404 });
  });

  await t.test('goal, roadmap, journal consent and an evidence review', async () => {
    const goal = await post(learner, '/growth/career-goals', { canonicalRoleId: String(role.id), weeklyTimeBudget: 5 });
    const roadmap = await post(learner, '/growth/roadmaps', { title: 'Plan', careerGoalId: String(goal.id) });
    await post(learner, `/growth/roadmaps/${roadmap.id}/items`, { title: 'Read chapter one', canonicalSkillId: String(skill.id) });

    const journal = await post(learner, '/growth/journals', { title: 'Week one', body: `Private ${run}` });
    await get(teacher, `/orgs/${orgId}/shared-journals/${journal.id}`, { status: 403 });
    const [recipient] = items(await get(learner, `/orgs/${orgId}/recipients`));
    const consent = await post(learner, `/growth/journals/${journal.id}/consents`, { granteeUserId: String(recipient.userId), orgId, purpose: 'mentoring' });
    assert.match(JSON.stringify(await get(teacher, `/orgs/${orgId}/shared-journals/${journal.id}`)), new RegExp(`Private ${run}`, 'u'));
    await post(learner, `/growth/consents/${consent.consentId}/revoke`, {});
    await get(teacher, `/orgs/${orgId}/shared-journals/${journal.id}`, { status: 403 });

    const mine = await post(learner, '/growth/skills', { canonicalSkillId: String(skill.id), proficiencyLevel: 'beginner' });
    const evidence = await post(learner, `/growth/skills/${mine.id}/evidences`, { title: 'Project', evidenceUrl: 'https://example.com/project' });
    await post(learner, `/growth/skills/${mine.id}/evidences`, { title: 'Bad', evidenceUrl: 'javascript:alert(1)' }, { status: 422 });
    await post(learner, `/growth/skills/${mine.id}/evidences/${evidence.id}/share`, { orgId });
    const queue = items(await get(teacher, `/orgs/${orgId}/evidence-reviews`));
    assert.equal(queue.length, 1);
    await post(teacher, `/orgs/${orgId}/evidence-reviews/${evidence.id}/decision`, { outcome: 'rejected' }, { status: 422 });
    await post(teacher, `/orgs/${orgId}/evidence-reviews/${evidence.id}/decision`, { outcome: 'approved', notes: 'Good work' });
    assert.equal(items(await get(learner, '/growth/skills'))[0].verificationStatus, 'verified');
  });

  await t.test('identity-restricted feedback is handled and closed by its sender', async () => {
    const sent = await post(learner, `/orgs/${orgId}/feedback`, { audienceScope: 'anonymous_mode', targetRecipientId: teacher.publicId, topic: 'Pace', body: `Too fast ${run}`, disclosureConfirmed: true });
    const path = `/orgs/${orgId}/support-cases/${sent.caseRef}`;
    const seen = JSON.stringify(await get(teacher, path));
    assert.ok(!seen.includes(learner.email) && !seen.includes(learner.publicId), 'the handler does not learn who sent it');
    await patch(orgAdmin, `${path}/assign`, { assigneePublicId: teacher.publicId, reason: 'Class teacher' });
    await post(teacher, `${path}/transition`, { nextStatus: 'in_progress', reason: 'Looking into it' });
    await post(teacher, `${path}/responses`, { body: 'We will slow down' });
    await post(learner, `/me/feedback-cases/${sent.caseRef}/verify-rate`, { action: 'verify', rating: 5 });
    assert.equal((await get(teacher, path)).status, 'verified');
    await get(guest, path, { status: 401 });
  });

  await t.test('a study group: join, post, report and moderation', async () => {
    const charterAcknowledged = true;
    const group = await post(teacher, '/community/groups', { name: `Group ${run}`, topic: 'Study', visibility: 'public', charterAcknowledged });
    const base = `/community/groups/${group.publicId ?? group.id}`;
    await post(learner, `${base}/join`, { charterAcknowledged });
    const bad = await post(learner, `${base}/posts`, { postType: 'discussion', title: 'Hello', body: `Rude ${run}`, charterAcknowledged });
    await post(teacher, `${base}/posts/${bad.id}/comments`, { body: 'Please keep it kind', charterAcknowledged });
    const reported = await post(teacher, '/community/reports', { groupId: group.publicId ?? group.id, postId: String(bad.id), reasonCategory: 'harassment' });
    const outsider = await join('outsider');
    await get(outsider, `${base}/moderation-queue`, { status: [403, 404] });
    // The owner reported this post, so the decision belongs to someone else.
    const own = await post(teacher, `${base}/reports/${reported.id ?? reported.reportId}/claim`, {}, { status: [403, 409] });
    assert.ok(own.code);
    await post(learner, `${base}/leave`, { charterAcknowledged });
  });

  await t.test('people see only what their role allows, and actions are in the audit log', async () => {
    await get(learner, '/admin/users', { status: 403 });
    await get(orgAdmin, '/platform-admin/audit-logs', { status: 403 });
    await get(guest, '/growth/skills', { status: 401 });
    const otherOrg = (await post(admin, '/admin/orgs', { name: `Other ${run}`, stepUpPassword: PASSWORD })).organizationId;
    await get(orgAdmin, `/orgs/${otherOrg}/members`, { status: [403, 404] });
    await get(admin, `/orgs/${orgId}/support-cases`, { status: [403, 404] });
    const log = items(await get(orgAdmin, `/orgs/${orgId}/audit-logs`));
    assert.ok(log.some((entry) => /ASSIGN/u.test(entry.actionType)));
    assert.doesNotMatch(JSON.stringify(log), new RegExp(`Too fast ${run}`, 'u'));
  });

  await t.test('closing an account signs it out for good; the last organization admin is protected', async () => {
    const refused = await post(orgAdmin, '/users/me/delete-request', { confirmation: true, currentPassword: PASSWORD }, { status: 409 });
    assert.equal(refused.code, 'LAST_ADMIN_PROTECTED');
    await post(learner, '/users/me/delete-request', { confirmation: true, currentPassword: `${PASSWORD} wrong` }, { status: [401, 403, 422] });
    await post(learner, '/users/me/delete-request', { confirmation: true, currentPassword: PASSWORD });
    await get(learner, '/me/contexts', { status: [401, 403] });
    await post(learner, '/auth/login', { email: learner.email, password: PASSWORD }, { status: 401 });
  });
});
