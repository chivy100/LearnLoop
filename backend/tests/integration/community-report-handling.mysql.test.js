/** Report handling against a real, disposable MySQL schema: severity, ownership, escalation and who may act. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { createCommunityService } from '../../src/modules/community/community.service.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';

test('[GATED MYSQL INTEGRATION] a report keeps its severity, owner and escalation until a moderator acts', {
  timeout: 60_000,
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test');
  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.ok(![3307, 3308].includes(config.MYSQL_PORT));
  const db = createDbGateway({ config });
  t.after(() => db.close());
  const auditWriter = createAuditWriter();
  const coordinator = createAuthzTransactionCoordinator({ dbGateway: db, auditWriter, policyEvaluator: evaluateAuthorization });
  const service = createCommunityService({ dbGateway: db, coordinator, auditWriter });
  const q = async (sql, params = []) => (await db.withConnection((c) => c.execute(sql, params)))[0];

  const person = async (label) => {
    const publicId = randomUUID();
    const email = `d3-${label}-${publicId}@example.invalid`;
    const id = (await q("INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at) VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))", [publicId, email, email, label])).insertId;
    return { id, auth: { userId: id, tokenVersion: '1' } };
  };
  const [owner, author, reporter, moderator, admin] = [await person('owner'), await person('author'), await person('reporter'), await person('moderator'), await person('admin')];
  await q("INSERT INTO platform_role_grants (user_id, role_code, status) VALUES (?, 'platform_moderator', 'active'), (?, 'platform_admin', 'active')", [moderator.id, admin.id]);
  const groupPublicId = randomUUID();
  const groupId = (await q("INSERT INTO study_groups (public_id, visibility, name, created_by_user_id) VALUES (?, 'public', 'Report handling test', ?)", [groupPublicId, owner.id])).insertId;
  for (const [who, role] of [[owner, 'group_owner'], [author, 'member'], [reporter, 'member']]) {
    await q('INSERT INTO group_memberships (study_group_id, user_id, role_code) VALUES (?, ?, ?)', [groupId, who.id, role]);
  }
  const report = async (reasonCategory) => {
    const postId = (await q("INSERT INTO community_posts (study_group_id, author_user_id, title, body) VALUES (?, ?, 'T', 'B')", [groupId, author.id])).insertId;
    return (await service.reportContent({ authContext: reporter.auth, groupPublicId, payload: { groupId: groupPublicId, postId, reasonCategory, details: null }, requestId: randomUUID() })).data.reportId;
  };
  const row = async (id) => (await q('SELECT status, severity, assigned_to_user_id AS assignee, escalated_at AS escalatedAt FROM content_reports WHERE id = ?', [id]))[0];
  const inGroup = (reportId, payload = {}) => ({ authContext: owner.auth, groupPublicId, reportId, payload, requestId: randomUUID() });
  const onPlatform = (who, reportId, payload = {}) => ({ authContext: who.auth, reportId, platform: true, payload, requestId: randomUUID() });
  const refuses = (promise, code) => assert.rejects(promise, (error) => { assert.equal(error.code, code, `${error.code}: ${error.message}`); return true; });

  const second = await person('second');
  await q("INSERT INTO platform_role_grants (user_id, role_code, status) VALUES (?, 'platform_moderator', 'active')", [second.id]);
  const serious = await report('harassment');
  const ordinary = await report('spam');

  await t.test('intake sets the severity from the reason and nobody owns the report yet', async () => {
    assert.deepEqual([(await row(serious)).severity, (await row(ordinary)).severity], ['high', 'normal']);
    assert.equal((await row(serious)).assignee, null);
  });

  await t.test('the group moderator takes a report and may correct its severity; a member may not', async () => {
    await refuses(service.claimReport({ ...inGroup(ordinary), authContext: reporter.auth }), 'FORBIDDEN');
    await service.claimReport(inGroup(ordinary, { severity: 'high' }));
    const saved = await row(ordinary);
    assert.deepEqual([saved.status, saved.severity, String(saved.assignee)], ['under_review', 'high', String(owner.id)]);
  });

  await t.test('escalation waits without an owner and Platform Admin cannot take or decide it', async () => {
    await service.moderateReport({ ...inGroup(serious), payload: { action: 'escalate', moderatorReason: 'needs the platform' } });
    const saved = await row(serious);
    assert.equal(saved.status, 'escalated');
    assert.equal(saved.assignee, null);
    assert.ok(saved.escalatedAt);
    await refuses(service.claimReport(onPlatform(admin, serious)), 'FORBIDDEN');
    await refuses(service.moderateReport({ ...onPlatform(admin, serious), payload: { action: 'hide', moderatorReason: 'x' } }), 'FORBIDDEN');
  });

  await t.test('a waiting report turns overdue and the platform moderator takes then closes it', async () => {
    await q('UPDATE content_reports SET escalated_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 25 HOUR) WHERE id = ?', [serious]);
    const find = async () => (await service.platformModerationQueue({ authContext: moderator.auth, limit: 100 })).items.find((item) => String(item.reportId) === String(serious));
    assert.deepEqual([(await find()).overdue, (await find()).assignedToMe], [true, false]);
    await service.claimReport(onPlatform(moderator, serious));
    assert.equal((await find()).assignedToMe, true);
    assert.equal('assigneeId' in (await find()), false);
    await service.moderateReport({ ...onPlatform(moderator, serious), payload: { action: 'hide', moderatorReason: 'harassment confirmed' } });
    assert.deepEqual([(await row(serious)).status, String((await row(serious)).assignee)], ['resolved', String(moderator.id)]);
    await refuses(service.claimReport(onPlatform(moderator, serious)), 'STATE_CONFLICT');
  });

  await t.test('two moderators cannot silently take the same report, and only one decision is recorded', async () => {
    const id = await report('harassment');
    await service.moderateReport({ ...inGroup(id), payload: { action: 'escalate', moderatorReason: 'platform' } });
    const claims = await Promise.allSettled([service.claimReport(onPlatform(moderator, id)), service.claimReport(onPlatform(second, id))]);
    assert.equal(claims.filter((c) => c.status === 'fulfilled').length, 1);
    assert.equal(claims.find((c) => c.status === 'rejected').reason.code, 'REPORT_ALREADY_CLAIMED');
    const owner1 = String((await row(id)).assignee);
    const other = owner1 === String(moderator.id) ? second : moderator;
    await refuses(service.claimReport({ ...onPlatform(other, id), payload: { severity: 'normal' } }), 'REPORT_ALREADY_CLAIMED');
    await service.claimReport({ ...onPlatform(other, id), payload: { takeOver: true } });
    assert.equal(String((await row(id)).assignee), String(other.id));
    const [audit] = await q("SELECT metadata_json FROM audit_logs WHERE action_code = 'COMMUNITY_REPORT_CLAIMED' AND target_ref = ? ORDER BY id DESC LIMIT 1", [String(id)]);
    assert.match(JSON.stringify(audit.metadata_json), /takenOverFromUserId/u);
    const decisions = await Promise.allSettled([moderator, second].map((who) => service.moderateReport({ ...onPlatform(who, id), payload: { action: 'dismiss', moderatorReason: 'checked' } })));
    assert.equal(decisions.filter((d) => d.status === 'fulfilled').length, 1);
    assert.equal(Number((await q('SELECT COUNT(*) AS n FROM moderation_actions WHERE content_report_id = ? AND action_type = ?', [id, 'dismiss_report']))[0].n), 1);
  });

  await t.test('overdue is counted over the whole queue at 24 and 72 hours', async () => {
    const before = (await service.platformModerationQueue({ authContext: moderator.auth, limit: 1 })).pagination.overdueTotal;
    const ages = [['harassment', 23, 0], ['harassment', 25, 1], ['spam', 71, 0], ['spam', 73, 1]];
    for (const [reason, hours] of ages) {
      const id = await report(reason);
      await service.moderateReport({ ...inGroup(id), payload: { action: 'escalate', moderatorReason: 'platform' } });
      await q('UPDATE content_reports SET escalated_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? HOUR) WHERE id = ?', [hours, id]);
    }
    const queue = await service.platformModerationQueue({ authContext: moderator.auth, limit: 1 });
    assert.equal(queue.pagination.overdueTotal, before + 2);
  });

  await t.test('without a platform moderator a report keeps waiting, and a revoked one loses access', async () => {
    const id = await report('harassment');
    await service.moderateReport({ ...inGroup(id), payload: { action: 'escalate', moderatorReason: 'platform' } });
    await q("UPDATE platform_role_grants SET status = 'revoked' WHERE role_code = 'platform_moderator' AND user_id IN (?, ?)", [moderator.id, second.id]);
    await refuses(service.platformModerationQueue({ authContext: moderator.auth }), 'FORBIDDEN');
    await refuses(service.claimReport(onPlatform(second, id)), 'FORBIDDEN');
    await refuses(service.moderateReport({ ...onPlatform(moderator, id), payload: { action: 'hide', moderatorReason: 'x' } }), 'FORBIDDEN');
    assert.equal((await row(id)).status, 'escalated');
    await q("UPDATE platform_role_grants SET status = 'active' WHERE role_code = 'platform_moderator' AND user_id = ?", [moderator.id]);
  });

  await t.test('nobody takes or decides a report they sent, and it can still be passed on', async () => {
    const byOwner = async () => {
      const postId = (await q("INSERT INTO community_posts (study_group_id, author_user_id, title, body) VALUES (?, ?, 'T', 'B')", [groupId, author.id])).insertId;
      return (await service.reportContent({ authContext: owner.auth, groupPublicId, payload: { groupId: groupPublicId, postId, reasonCategory: 'spam', details: null }, requestId: randomUUID() })).data.reportId;
    };
    const id = await byOwner();
    const item = (await service.groupModerationQueue({ authContext: owner.auth, groupPublicId, limit: 100 })).items.find((entry) => String(entry.reportId) === String(id));
    assert.equal(item.reportedByMe, true);
    assert.equal('reporterId' in item, false);
    await refuses(service.claimReport(inGroup(id)), 'RECUSAL_REQUIRED');
    for (const action of ['hide', 'remove', 'warn', 'dismiss']) {
      await refuses(service.moderateReport({ ...inGroup(id), payload: { action, moderatorReason: 'mine' } }), 'RECUSAL_REQUIRED');
    }
    assert.equal((await row(id)).status, 'open');
    await service.moderateReport({ ...inGroup(id), payload: { action: 'escalate', moderatorReason: 'someone else has to decide' } });
    // The same person holding the platform role is refused there too; an independent moderator decides.
    await q("INSERT INTO platform_role_grants (user_id, role_code, status) VALUES (?, 'platform_moderator', 'active')", [owner.id]);
    await refuses(service.claimReport(onPlatform(owner, id)), 'RECUSAL_REQUIRED');
    await refuses(service.moderateReport({ ...onPlatform(owner, id), payload: { action: 'hide', moderatorReason: 'mine' } }), 'RECUSAL_REQUIRED');
    await q("UPDATE platform_role_grants SET status = 'revoked' WHERE role_code = 'platform_moderator' AND user_id = ?", [owner.id]);
    const seen = (await service.platformModerationQueue({ authContext: moderator.auth, limit: 100 })).items.find((entry) => String(entry.reportId) === String(id));
    assert.equal(seen.reportedByMe, false);
    await service.moderateReport({ ...onPlatform(moderator, id), payload: { action: 'dismiss', moderatorReason: 'checked' } });
    assert.equal((await row(id)).status, 'dismissed');
  });

  await t.test('claims and decisions are in the audit log', async () => {
    const actions = await q("SELECT action_code FROM audit_logs WHERE target_type = 'content_report' AND target_ref = ?", [String(serious)]);
    const codes = actions.map((item) => item.action_code);
    for (const code of ['COMMUNITY_MODERATION_ESCALATE', 'COMMUNITY_REPORT_CLAIMED', 'COMMUNITY_MODERATION_HIDE']) assert.ok(codes.includes(code), code);
  });
});
