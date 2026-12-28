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
  const runtime = createServerRuntime({ rawEnv, mailer: { mode: 'test', sendVerificationEmail: collect('verify'), sendPasswordResetEmail: collect('reset'), sendPasswordChangedEmail: collect('changed') } });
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

  await t.test('two tabs refreshing at the same moment keep the session', async () => {
    const who = await join('twotabs');
    for (let round = 0; round < 6; round += 1) {
      await login(who);
      const tabs = [{ ...who }, { ...who }];
      await Promise.all(tabs.map((tab) => post(tab, '/auth/refresh', {}, { status: [200, 409] })));
      const winner = tabs.find((tab) => tab.cookie !== who.cookie);
      await post(winner, '/auth/refresh', {});
    }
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
    assert.deepEqual([context.organizationPublicId, context.roles], [orgId, ['instructor']]);
    const [added] = items(await get(teacher, '/me/notifications'));
    assert.deepEqual([added.event, added.organization.publicId, added.params.roles, added.read], ['ORG_MEMBER_ADDED', orgId, ['instructor'], false]);
    const summary = await get(teacher, '/me/notifications/summary');
    assert.equal(summary.unread, 1);
    await post(learner, '/me/notifications/read', { ids: [added.id] });
    assert.equal((await get(teacher, '/me/notifications/summary')).unread, 1, "nobody marks another person's notice");
    await post(teacher, '/me/notifications/read', { upToId: summary.latestUnreadId });
    assert.equal((await get(teacher, '/me/notifications/summary')).unread, 0);
    await post(teacher, '/me/notifications/read', { upToId: 'yesterday' }, { status: 422 });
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
    const proposals = '/admin/market/taxonomy/proposals';
    await post(admin, '/market/taxonomy/admin/skills', { code: `skill-${run}`, name: `Skill ${run}` }, { status: 404 });
    const skillProposal = await post(admin, proposals, { proposalKind: 'new_skill', proposedTerm: `Skill ${run}`, code: `skill-${run}`, category: 'Test' });
    const roleProposal = await post(admin, proposals, { proposalKind: 'new_role', proposedTerm: `Role ${run}`, code: `role-${run}`, domainTrack: 'software_engineering' });
    assert.equal((await post(admin, `${proposals}/${skillProposal.id}/review`, { decision: 'approve' }, { status: 403 })).code, 'RECUSAL_REQUIRED');
    for (const sent of [skillProposal, roleProposal]) await post(secondAdmin, `${proposals}/${sent.id}/review`, { decision: 'approve' });
    assert.equal((await post(admin, proposals, { proposalKind: 'new_skill', proposedTerm: `SKILL ${run}` }, { status: 409 })).code, 'TAXONOMY_TERM_EXISTS');
    // Accents make a different word, in the catalogue as well as in the check.
    const accented = await post(admin, proposals, { proposalKind: 'alias_to_skill', proposedTerm: `Lớp ${run}`, targetSkillId: (await get(admin, '/market/taxonomy/admin')).skills.find((entry) => entry.code === `skill-${run}`).id });
    await post(secondAdmin, `${proposals}/${accented.id}/review`, { decision: 'approve' });
    const catalog = await get(admin, '/market/taxonomy/admin?includeDeprecated=true');
    skill = catalog.skills.find((entry) => entry.code === `skill-${run}`);
    role = catalog.roles.find((entry) => entry.code === `role-${run}`);
    const other = await post(admin, proposals, { proposalKind: 'alias_to_skill', proposedTerm: `Lợp ${run}`, targetSkillId: skill.id });
    await post(admin, `${proposals}/${other.id}/withdraw`, {});
    const retire = await post(admin, proposals, { proposalKind: 'retire_skill', targetSkillId: skill.id });
    await post(secondAdmin, `${proposals}/${retire.id}/review`, { decision: 'reject' }, { status: 422 });
    await post(secondAdmin, `${proposals}/${retire.id}/review`, { decision: 'reject', reviewNote: 'Still used' });
    const history = items(await get(admin, `${proposals}?view=decided`));
    assert.equal(history.find((entry) => entry.id === retire.id).reviewNote, 'Still used');
    assert.ok(items(await get(admin, '/me/notifications')).some((notice) => notice.event === 'TAXONOMY_PROPOSAL_DECIDED'));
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
    const short = await post(learner, '/growth/journals', { title: 'Week two', body: 'Soon deleted' });
    await post(learner, `/growth/journals/${short.id}/consents`, { granteeUserId: String(recipient.userId), orgId, purpose: 'mentoring' });
    assert.equal(items(await get(teacher, '/me/notifications'))[0].event, 'JOURNAL_SHARED');
    await call(learner, 'DELETE', `/growth/journals/${short.id}`);

    const mine = await post(learner, '/growth/skills', { canonicalSkillId: String(skill.id), proficiencyLevel: 'beginner' });
    const evidence = await post(learner, `/growth/skills/${mine.id}/evidences`, { title: 'Project', evidenceUrl: 'https://example.com/project' });
    await post(learner, `/growth/skills/${mine.id}/evidences`, { title: 'Bad', evidenceUrl: 'javascript:alert(1)' }, { status: 422 });
    await post(learner, `/growth/skills/${mine.id}/evidences/${evidence.id}/share`, { orgId });
    const queue = items(await get(teacher, `/orgs/${orgId}/evidence-reviews`));
    assert.equal(queue.length, 1);
    await post(teacher, `/orgs/${orgId}/evidence-reviews/${evidence.id}/decision`, { outcome: 'rejected' }, { status: 422 });
    await post(teacher, `/orgs/${orgId}/evidence-reviews/${evidence.id}/decision`, { outcome: 'approved', notes: 'Good work' });

    // The verification belongs to the level that was reviewed, and putting work away keeps its history.
    const mySkill = async () => items(await get(learner, '/growth/skills')).find((skill) => skill.id === mine.id);
    const before = await mySkill();
    assert.equal(before.verifiedLevel, before.proficiencyLevel);
    assert.ok(before.verifiedOrganizationName);
    const other = before.verifiedLevel === 'advanced' ? 'beginner' : 'advanced';
    await patch(learner, `/growth/skills/${mine.id}`, { proficiencyLevel: other });
    assert.deepEqual([(await mySkill()).verificationStatus, (await mySkill()).verifiedLevel], ['self_reported', before.verifiedLevel]);
    await patch(learner, `/growth/skills/${mine.id}`, { proficiencyLevel: before.verifiedLevel });
    assert.equal((await mySkill()).verificationStatus, 'verified');
    await call(learner, 'DELETE', `/growth/skills/${mine.id}`, undefined, { status: 409 });
    const second = await post(learner, `/growth/skills/${mine.id}/evidences`, { title: 'Again', evidenceUrl: 'https://example.com/project' });
    assert.deepEqual(second.warnings, ['DUPLICATE_EVIDENCE_LINK']);
    await post(learner, `/growth/skills/${mine.id}/evidences`, { title: 'Inside', evidenceUrl: 'http://192.168.1.4/x' }, { status: 422 });
    await post(learner, `/growth/skills/${mine.id}/evidences/${second.id}/share`, { orgId });
    await patch(learner, `/growth/skills/${mine.id}`, { archived: true });
    assert.equal(items(await get(teacher, `/orgs/${orgId}/evidence-reviews`)).some((item) => item.evidenceId === second.id), false, 'nothing put away waits for review');
    await post(learner, `/growth/skills/${mine.id}/evidences`, { title: 'Late', evidenceUrl: 'https://example.com/late' }, { status: 409 });
    assert.ok((await mySkill()).archivedAt);
    await patch(learner, `/growth/skills/${mine.id}`, { archived: false });
    const kept = items(await get(learner, `/growth/skills/${mine.id}/evidences`));
    assert.equal(kept.find((item) => item.id === evidence.id).reviewStatus, 'approved');
    assert.equal(kept.find((item) => item.id === second.id).reviewStatus, 'unreviewed');
    await patch(learner, `/growth/skills/${mine.id}/evidences/${evidence.id}`, { archived: true });
    assert.ok(items(await get(learner, `/growth/skills/${mine.id}/evidences`)).find((item) => item.id === evidence.id).archivedAt);
    await patch(learner, `/growth/skills/${mine.id}/evidences/${evidence.id}`, { archived: false });
    assert.equal(items(await get(learner, '/growth/skills'))[0].verificationStatus, 'verified');
  });

  await t.test('identity-restricted feedback is handled and closed by its sender', async () => {
    const sent = await post(learner, `/orgs/${orgId}/feedback`, { audienceScope: 'anonymous_mode', targetRecipientId: teacher.publicId, topic: 'Pace', body: `Too fast ${run}`, disclosureConfirmed: true });
    const path = `/orgs/${orgId}/support-cases/${sent.caseRef}`;
    assert.deepEqual((await get(teacher, '/me/notifications/summary')).casesWaiting.map((one) => [one.organizationPublicId, one.total]), [[orgId, 1]], 'feedback sent to the teacher waits for the teacher');
    assert.deepEqual((await get(orgAdmin, '/me/notifications/summary')).casesWaiting, [], 'and for nobody else');
    const seen = JSON.stringify(await get(teacher, path));
    assert.ok(!seen.includes(learner.email) && !seen.includes(learner.publicId), 'the handler does not learn who sent it');
    await patch(orgAdmin, `${path}/assign`, { assigneePublicId: teacher.publicId, reason: 'Class teacher' });
    await post(teacher, `${path}/transition`, { nextStatus: 'in_progress', reason: 'Looking into it' });
    await post(teacher, `${path}/responses`, { body: 'We will slow down' });
    assert.equal((await get(learner, '/me/notifications/summary')).feedbackUpdates, 1);
    assert.deepEqual(items(await get(learner, '/me/feedback-cases')).map((one) => one.hasUpdate), [true]);
    await post(teacher, '/me/feedback-cases/seen', { caseRefs: [sent.caseRef] });
    assert.equal((await get(learner, '/me/notifications/summary')).feedbackUpdates, 1, 'only the sender can mark their own feedback as seen');
    await post(learner, '/me/feedback-cases/seen', { caseRefs: [sent.caseRef] });
    assert.equal((await get(learner, '/me/notifications/summary')).feedbackUpdates, 0);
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

  await t.test('accented search text and addresses find nothing instead of failing', async () => {
    const accented = 'trò chuyện';
    const q = `q=${encodeURIComponent(accented)}`;
    const cases = [
      [orgAdmin, ['education/units', 'education/programs', 'education/cohorts', 'support-cases', 'members', 'improvement-proposals', 'audit-logs'].map((path) => `/orgs/${orgId}/${path}?${q}`)],
      [orgAdmin, [`/orgs/${orgId}/audit-logs?${q}&qActions=ORG_MEMBER_ROLES_UPDATED&qTargetTypes=org_membership`]],
      [learner, ['/me/feedback-cases', '/growth/skills', '/growth/career-goals', '/growth/roadmaps', '/growth/journals', '/community/groups'].map((path) => `${path}?${q}`)],
      [admin, [`/platform-admin/audit-logs?${q}`, `/admin/orgs?search=${encodeURIComponent(accented)}`, `/admin/users?search=${encodeURIComponent(accented)}`]],
    ];
    for (const [who, paths] of cases) for (const path of paths) await get(who, path);
    for (const path of ['/community/groups/', '/profiles/']) await get(learner, `${path}${encodeURIComponent(accented)}`, { status: 404 });
  });

  await t.test('each person is told what concerns them, without names, and the log says who did what', async () => {
    const eventsOf = async (who) => items(await get(who, '/me/notifications?limit=50')).map((one) => one.event).sort();
    assert.deepEqual(await eventsOf(learner), ['COHORT_JOINED', 'EVIDENCE_REVIEWED', 'GROUP_COMMENT_RECEIVED', 'ORG_MEMBER_ADDED']);
    const aboutComment = items(await get(learner, '/me/notifications?limit=50')).find((one) => one.event === 'GROUP_COMMENT_RECEIVED');
    const { posts } = await get(learner, `/community/groups/${aboutComment.params.groupId}/posts?postId=${aboutComment.params.postId}&limit=1`);
    assert.deepEqual(posts.map((one) => String(one.id)), [aboutComment.params.postId], 'the notice leads to the post that was commented on');
    // The journal notices went away with the consent and with the journal. When the sender confirms
    // an answer nobody is told, because the moment would say something about the sender.
    assert.deepEqual(await eventsOf(teacher), ['COHORT_STAFF_ASSIGNED', 'EVIDENCE_WAITING', 'ORG_MEMBER_ADDED', 'SUPPORT_CASE_ASSIGNED']);
    assert.deepEqual(await eventsOf(orgAdmin), ['ORG_APPROVED', 'ORG_MEMBER_ADDED']);
    const everything = JSON.stringify([await get(teacher, '/me/notifications?limit=50'), await get(teacher, '/me/notifications/summary')]);
    for (const secret of [learner.email, learner.publicId, 'Learner', `Too fast ${run}`]) assert.ok(!everything.includes(secret), 'a notice never says who sent feedback or shared evidence');
    await get(guest, '/me/notifications', { status: 401 });
    await get(learner, '/me/notifications?limit=500', { status: 422 });

    const log = items(await get(orgAdmin, `/orgs/${orgId}/audit-logs?limit=100`));
    const entry = (code) => log.find((one) => one.actionType === code);
    assert.deepEqual([entry('EDU_COHORT_CREATED').actorName, entry('EDU_COHORT_CREATED').targetName], ['org-admin', 'Class']);
    assert.deepEqual([entry('PLATFORM_ORG_ADMIN_ASSIGNED').actorKind, entry('PLATFORM_ORG_ADMIN_ASSIGNED').actorName], ['platform', null], 'a platform act reaches the organization log, without the admin name');
    assert.ok(entry('PLATFORM_ORG_DRAFT_CREATED') && entry('PLATFORM_ORG_APPROVED'));
    for (const code of ['GROWTH_EVIDENCE_SHARED', 'GROWTH_JOURNAL_CONSENT_GRANTED', 'GROWTH_JOURNAL_CONSENT_REVOKED']) assert.deepEqual([entry(code).actorKind, entry(code).actorName, entry(code).targetName], ['withheld', null, null], code);
    assert.deepEqual([entry('SUPPORT_CASE_TRANSITION').actorName, entry('SUPPORT_CASE_TRANSITION').targetName], ['teacher', null]);
    assert.ok(!log.some((one) => /IDENTITY_RESTRICTED|VERIFIED|WITHDRAW/u.test(one.actionType)), 'what the sender did with their feedback is not in the log');
    const search = async (query) => items(await get(orgAdmin, `/orgs/${orgId}/audit-logs?limit=100&${query}`)).map((one) => one.actionType);
    assert.ok((await search('q=Class')).includes('EDU_COHORT_CREATED'));
    assert.deepEqual((await search('q=zzz&qActions=EDU_COHORT_CREATED')), ['EDU_COHORT_CREATED']);
    assert.equal((await search(`q=${encodeURIComponent('Learner')}`)).includes('GROWTH_JOURNAL_CONSENT_GRANTED'), false, 'searching a name does not give a withheld person away');
    const platformLog = items(await get(admin, '/platform-admin/audit-logs?limit=100&actionType=PLATFORM_ORG_APPROVED'));
    assert.ok(platformLog.some((one) => one.organizationName === `Org ${run}` && one.actorName === 'admin'));
  });

  await t.test('a class is chosen, an answer can be continued, staff notes stay with staff, and identity is only asked for', async () => {
    const [only] = await get(learner, '/me/learning-cohorts');
    assert.deepEqual([only.cohortId, only.organizationPublicId, only.cohortName], [cohortId, orgId, 'Class']);
    const base = `/orgs/${orgId}/education`;
    const [programs] = [items(await get(orgAdmin, `${base}/programs`))];
    const second = String((await post(orgAdmin, `${base}/cohorts`, { programId: String(programs[0].id), code: `C2-${run}`, name: 'Second class', termLabel: '2026-2027' })).id);
    const member = items(await get(orgAdmin, `/orgs/${orgId}/members`)).find((one) => one.userPublicId === learner.publicId || one.publicId === learner.publicId || one.email === learner.email);
    await post(orgAdmin, `${base}/cohorts/${second}/members`, { orgMembershipId: String(member.id ?? member.membershipId) });
    const feedback = { audienceScope: 'anonymous_mode', targetRecipientId: teacher.publicId, topic: 'Labs', body: `Need another lab ${run}`, disclosureConfirmed: true };
    assert.equal((await post(learner, `/orgs/${orgId}/feedback`, feedback, { status: 422 })).code, 'VALIDATION_ERROR', 'two classes: the learner has to say which');
    await post(learner, `/orgs/${orgId}/pulses`, { confidenceLevel: 2 }, { status: 422 });
    const checkIn = await post(learner, `/orgs/${orgId}/pulses`, { confidenceLevel: 2, cohortId: second });
    assert.equal(checkIn.cohortName, 'Second class');
    const own = await post(learner, '/growth/pulses', { confidenceLevel: 4 });
    assert.equal(own.organizationPublicId ?? null, null);
    assert.ok(items(await get(learner, '/growth/pulses')).some((one) => one.cohortName === 'Second class'), 'one history for both kinds');
    const recipients = await get(learner, `/orgs/${orgId}/recipients?purpose=mentor&cohortId=${cohortId}`);
    assert.equal(items(recipients)[0].inCohort, true, 'the class staff come first');

    const sent = await post(learner, `/orgs/${orgId}/feedback`, { ...feedback, cohortId: second });
    const path = `/orgs/${orgId}/support-cases/${sent.caseRef}`;
    const mine = async () => items(await get(learner, '/me/feedback-cases')).find((one) => one.caseRef === sent.caseRef);
    await post(teacher, `${path}/transition`, { nextStatus: 'classified' }, { status: 422 });
    await post(teacher, `${path}/transition`, { nextStatus: 'assigned' });
    await post(teacher, `${path}/transition`, { nextStatus: 'in_progress' });
    await post(learner, `/me/feedback-cases/${sent.caseRef}/verify-rate`, { action: 'reopen', message: 'Too early' }, { status: 409 });
    await post(teacher, `${path}/responses`, { body: 'First answer', internalNote: `Staff only ${run}` });
    await post(learner, `/me/feedback-cases/${sent.caseRef}/verify-rate`, { action: 'reopen' }, { status: 422 });
    await post(teacher, `/me/feedback-cases/${sent.caseRef}/verify-rate`, { action: 'reopen', message: 'Not mine' }, { status: 404 });
    await post(learner, `/me/feedback-cases/${sent.caseRef}/verify-rate`, { action: 'reopen', message: 'Still stuck' });
    assert.equal((await get(teacher, '/me/notifications/summary')).casesWaiting[0].total >= 1, true);
    const reopened = await get(teacher, path);
    assert.deepEqual([reopened.status, reopened.reopened], ['in_progress', true]);
    assert.deepEqual(reopened.responses.map((one) => [one.responderType, one.body]), [['handler', 'First answer'], ['sender_masked', 'Still stuck']]);
    assert.ok(JSON.stringify(reopened.history).includes(`Staff only ${run}`));
    await post(teacher, `${path}/responses`, { body: 'Second answer' });
    await post(teacher, `${path}/responses`, { body: 'One more detail' });
    const seenBySender = JSON.stringify(await mine());
    assert.ok(seenBySender.includes('One more detail') && seenBySender.includes('Still stuck'));
    assert.ok(!seenBySender.includes(`Staff only ${run}`), 'an internal note never reaches the sender');
    // Nothing the sender wrote or did keeps a time of day.
    const [stamps] = await db.withConnection((conn) => conn.execute(
      `SELECT r.created_at, r.updated_at FROM case_responses r JOIN support_cases s ON s.id = r.support_case_id WHERE s.case_ref = ? AND r.responder_type = 'sender_masked'
       UNION ALL SELECT h.created_at, h.updated_at FROM case_status_history h JOIN support_cases s ON s.id = h.support_case_id WHERE s.case_ref = ? AND h.actor_role_label = 'learner'`,
      [sent.caseRef, sent.caseRef],
    ));
    assert.ok(stamps.length >= 3);
    for (const row of stamps) for (const value of [row.created_at, row.updated_at]) assert.match(new Date(value).toISOString(), /T00:00:00\.000Z$|T17:00:00\.000Z$/u);

    const why = 'A serious safety concern was described in this case';
    await post(learner, `${path}/identity-requests`, { reason: why }, { status: [403, 404] });
    await post(teacher, `${path}/identity-requests`, { reason: 'short' }, { status: 422 });
    await post(teacher, `${path}/identity-requests`, { reason: why });
    await post(teacher, `${path}/identity-requests`, { reason: why }, { status: 409 });
    assert.equal((await get(teacher, path)).identityRequest.status, 'pending');
    assert.ok(items(await get(admin, '/me/notifications?limit=50')).some((one) => one.event === 'SUPPORT_IDENTITY_REQUEST_WAITING'));
    await get(teacher, '/admin/support/identity-requests', { status: 403 });
    const queue = await get(admin, '/admin/support/identity-requests');
    assert.equal(queue.executorPublicId, admin.publicId);
    const asked = queue.items.find((one) => one.caseRef === sent.caseRef);
    assert.ok(!JSON.stringify(queue).includes(learner.publicId) && !JSON.stringify(queue).includes(learner.email));
    await post(teacher, `/admin/support/identity-requests/${asked.id}/decline`, { reason: why }, { status: 403 });
    await post(admin, `/admin/support/identity-requests/${asked.id}/decline`, { reason: 'Not enough grounds to reveal the sender' });
    await post(admin, `/admin/support/identity-requests/${asked.id}/decline`, { reason: 'Not enough grounds to reveal the sender' }, { status: 409 });
    const answered = (await get(teacher, path)).identityRequest;
    assert.deepEqual([answered.status, answered.declineReason], ['declined', 'Not enough grounds to reveal the sender']);
    assert.ok(items(await get(teacher, '/me/notifications?limit=50')).some((one) => one.event === 'SUPPORT_IDENTITY_REQUEST_CLOSED'));
    assert.ok(!JSON.stringify(await mine()).includes('safety concern'), 'the sender is not told that anyone asked');

    await post(teacher, `${path}/transition`, { nextStatus: 'closed' }, { status: 422 });
    await post(teacher, `${path}/transition`, { nextStatus: 'closed', reason: 'Lab added', internalNote: 'Follow up next term' });
    assert.ok(JSON.stringify(await mine()).includes('Lab added'));
    assert.ok(!JSON.stringify(await mine()).includes('Follow up next term'));
  });

  await t.test('a suspended organization stays visible to its members, who are told when it closes and reopens', async () => {
    const setStatus = (status) => patch(admin, `/admin/orgs/${orgId}/status`, { status, reason: 'Checked', stepUpPassword: PASSWORD });
    await setStatus('suspended');
    assert.deepEqual((await get(teacher, '/me/contexts')).orgContexts.map((one) => [one.name, one.organizationStatus]), [[`Org ${run}`, 'suspended']]);
    assert.equal((await get(orgAdmin, `/orgs/${orgId}/members`, { status: 403 })).code, 'ORG_SUSPENDED');
    await setStatus('approved');
    await get(orgAdmin, `/orgs/${orgId}/members`);
    const notices = items(await get(teacher, '/me/notifications?limit=50')).filter((one) => /^ORG_(SUSPENDED|REOPENED)$/u.test(one.event));
    assert.deepEqual(notices.map((one) => [one.event, one.organization.name]), [['ORG_REOPENED', `Org ${run}`], ['ORG_SUSPENDED', `Org ${run}`]]);
  });

  await t.test('a signed-in person changes their password: other devices are signed out, this one stays', async () => {
    const next = `${PASSWORD} moi hon 42`;
    const change = (who, body, options) => post(who, '/users/me/password', body, options);
    assert.equal((await change(teacher, { currentPassword: `${PASSWORD} sai`, newPassword: next }, { status: 401 })).code, 'STEP_UP_REQUIRED');
    assert.equal((await change(teacher, { currentPassword: PASSWORD, newPassword: PASSWORD }, { status: 422 })).code, 'PASSWORD_UNCHANGED');
    const changed = await change(teacher, { currentPassword: PASSWORD, newPassword: next });
    await get(teacher, '/me/contexts', { status: 401 });
    teacher.token = changed.accessToken;
    await get(teacher, '/me/contexts');
    const [active] = await db.withConnection((c) => c.execute("SELECT s.id FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE u.public_id = ? AND s.status = 'active'", [teacher.publicId]));
    assert.equal(active.length, 1);
    assert.ok(mailFor('changed', teacher), 'the owner is told by email');
    await post(guest, '/auth/login', { email: teacher.email, password: PASSWORD }, { status: 401 });
  });

  await t.test('the preview says what closing would do, and only a Platform Admin sees it for others', async () => {
    const mine = await get(orgAdmin, '/users/me/closure-preview');
    assert.deepEqual(mine.organizations.map((one) => [one.name, one.onlyAdmin]), [[`Org ${run}`, true]]);
    const theirs = await get(admin, `/admin/users/${learner.publicId}/closure-preview`);
    assert.ok(Array.isArray(theirs.groups) && theirs.contentKept.posts >= 0);
    await get(orgAdmin, `/admin/users/${learner.publicId}/closure-preview`, { status: 403 });
    const refused = await post(admin, `/admin/users/${orgAdmin.publicId}/closure-requests`, { reason: 'x', stepUpPassword: PASSWORD }, { status: 409 });
    assert.equal(refused.code, 'LAST_ORG_ADMIN_PROTECTED');
    assert.deepEqual(refused.details.map((one) => one.message), [`Org ${run}`]);
  });

  await t.test('closing an account signs it out for good; the last organization admin is protected', async () => {
    const refused = await post(orgAdmin, '/users/me/delete-request', { confirmation: true, currentPassword: PASSWORD }, { status: 409 });
    assert.equal(refused.code, 'LAST_ADMIN_PROTECTED');
    await post(learner, '/users/me/delete-request', { confirmation: true, currentPassword: `${PASSWORD} wrong` }, { status: [401, 403, 422] });
    await post(learner, '/users/me/delete-request', { confirmation: true, currentPassword: PASSWORD });
    await get(learner, '/me/contexts', { status: [401, 403] });
    const [left] = await db.withConnection((c) => c.execute('SELECT n.id FROM user_notifications n JOIN users u ON u.id = n.user_id WHERE u.public_id = ?', [learner.publicId]));
    assert.deepEqual(left, [], 'a closed account keeps no notices');
    await post(learner, '/auth/login', { email: learner.email, password: PASSWORD }, { status: 401 });
  });

});
