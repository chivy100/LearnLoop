import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDeterministicGap } from '../../src/modules/growth/gap-analysis.js';
import {
  parseCareerGoalCreateBody, parseJournalBody, parseSkillCreateBody,
  parseRoadmapItemBody, parseEvidenceReviewDecisionBody,
} from '../../src/modules/growth/growth.schemas.js';
import { createPersonalGrowthService } from '../../src/modules/growth/personal-growth.service.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

test('gap classification is deterministic and keeps confidence separate from status', () => {
  const result = buildDeterministicGap({
    requirements: [
      { canonical_skill_id: 1, code: 'A', name: 'Assessed', importance_tier: 'core_required', weight_pct: '30.00' },
      { canonical_skill_id: 2, code: 'B', name: 'Self report', importance_tier: 'nice_to_have', weight_pct: '10.00' },
      { canonical_skill_id: 3, code: 'C', name: 'Missing', importance_tier: 'core_required', weight_pct: '60.00' },
    ],
    userSkills: [
      { canonical_skill_id: 1, proficiency_level: 'beginner', verification_status: 'assessed', has_assessment: 1, has_evidence: 0, has_approved_evidence: 0 },
      { canonical_skill_id: 2, proficiency_level: 'advanced', verification_status: 'self_reported', has_assessment: 0, has_evidence: 0, has_approved_evidence: 0 },
    ],
  });
  assert.deepEqual(result.items.map(({ status, confidence }) => [status, confidence]), [[null, 'medium'], ['partially_met', 'low'], ['missing', 'none']]);
  assert.equal(result.items[0].evidenceState, 'assessed');
  assert.equal(result.items.some(({ status }) => status === 'met'), false);
  assert.match(result.formula, /no target level is present/iu);
  assert.equal(result.items.length, 3);
});

test('goal validation rejects non-calendar dates and extra privilege fields', () => {
  assert.throws(() => parseCareerGoalCreateBody({ canonicalRoleId: '1', targetDate: '2026-02-30' }));
  assert.throws(() => parseCareerGoalCreateBody({ canonicalRoleId: '1', status: 'active', ownerUserId: '2' }));
});

test('skill writes cannot set verification status and review notes are required', () => {
  assert.throws(() => parseSkillCreateBody({ canonicalSkillId: '1', proficiencyLevel: 'beginner', verificationStatus: 'verified' }));
  assert.throws(() => parseEvidenceReviewDecisionBody({ outcome: 'rejected' }));
  assert.equal(parseEvidenceReviewDecisionBody({ outcome: 'approved' }).outcome, 'approved');
});

test('roadmap and journal contracts reject mass assignment', () => {
  assert.throws(() => parseRoadmapItemBody({ title: 'Study', status: 'completed', ownerUserId: '2' }));
  assert.throws(() => parseJournalBody({ title: 'Private', body: 'text', isPrivate: false }));
  assert.equal(parseJournalBody({ title: 'Private', body: 'text' }).body, 'text');
});

test('creates an owner-bound private journal using the active transaction', async () => {
  const statements = [];
  const tx = { async execute(sql, params) {
    statements.push({ sql, params });
    if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
    if (sql.startsWith('INSERT INTO learning_journals')) return [{ insertId: 91 }, []];
    if (sql.startsWith('SELECT id, title, body, is_private')) return [[{ id: 91, title: 'Reflection', body: 'private body', is_private: 1, created_at: 'now', updated_at: 'now' }], []];
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const service = createPersonalGrowthService({ dbGateway: { async withTransaction(callback) { return callback(tx); } } });
  const journal = await service.createJournal({ authContext: { userId: 7 }, payload: { title: 'Reflection', body: 'private body' } });
  assert.equal(journal.isPrivate, true);
  const insert = statements.find(({ sql }) => sql.startsWith('INSERT INTO learning_journals'));
  assert.match(insert.sql, /VALUES \(\?, \?, \?, 1\)/u);
  assert.deepEqual(insert.params, [7, 'Reflection', 'private body']);
});

test('public profile requires a shared active group and projects only explicitly public fields', async () => {
  const calls = [];
  const tx = { async execute(sql, params) {
    calls.push(sql);
    if (sql.includes('FROM users target')) return [[{ id: 9, display_name: 'Public learner' }], []];
    if (sql.includes('FROM learner_profiles')) return [[{ headline: 'Public headline', bio: 'Private biography', headline_visibility: 'public_in_community', bio_visibility: 'private' }], []];
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const service = createPersonalGrowthService({ dbGateway: { async withTransaction(callback) { return callback(tx); } } });
  const result = await service.getPublicProfile({ authContext: { userId: 8 }, publicUserRef: 'target-ref' });
  assert.deepEqual(result, { displayName: 'Public learner', headline: 'Public headline' });
  assert.match(calls[0], /viewer_group\.status = 'active'/u);
  assert.match(calls[0], /target_group\.status = 'active'/u);
});

test('evidence list verifies owner before returning active non-redacted URLs', async () => {
  const statements = [];
  const tx = { async execute(sql, params) {
    statements.push({ sql, params });
    if (sql.startsWith('SELECT id, archived_at FROM user_skills')) return [[{ id: 4 }], []];
    if (sql.includes('FROM skill_evidence')) return [[{ id: 12, title: 'Portfolio', evidence_type: 'portfolio', description: null, evidence_url: 'https://example.test', completed_on: null, visibility: 'private', review_status: 'unreviewed', created_at: 'now', updated_at: 'now' }], []];
    if (sql.includes('FROM membership_scoped_shares')) return [[{ skill_evidence_id: 12, public_id: 'org-public-id' }], []];
    if (sql.includes('FROM skill_evidence_reviews')) return [[], []];
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const service = createPersonalGrowthService({ dbGateway: { async withTransaction(callback) { return callback(tx); } } });
  const result = await service.listSkillEvidence({ authContext: { userId: 7 }, skillId: '4' });
  assert.equal(result[0].evidenceUrl, 'https://example.test');
  assert.deepEqual(result[0].sharedOrganizationPublicIds, ['org-public-id']);
  assert.deepEqual(statements[0].params, ['4', 7]);
  assert.match(statements[1].sql, /owner_user_id = \?/u);
  assert.match(statements[1].sql, /redaction_state = 'active'/u);
});

test('evidence share revocation is owner-scoped, audited and returns to private when last share is revoked', async () => {
  const statements = [];
  const orgPublicId = '00000000-0000-4000-8000-000000000001';
  const tx = { async execute(sql, params) {
    statements.push({ sql, params });
    if (sql.includes('FROM organizations WHERE')) return params[0] === orgPublicId || params[1] === orgPublicId ? [[{ id: 3, public_id: orgPublicId, status: 'approved' }], []] : [[], []];
    if (sql.includes('FROM users WHERE')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
    if (sql.includes('FROM org_memberships WHERE')) return [[{ id: 70, organization_id: 3, user_id: 7, status: 'active', permission_version: '1' }], []];
    if (sql.includes('FROM membership_roles WHERE')) return [[{ role_code: 'learner' }], []];
    if (sql.includes('FROM membership_scoped_shares share') && sql.includes('JOIN skill_evidence se')) return [[{ id: 80, organization_id: 3 }], []];
    if (sql.startsWith('SELECT id FROM membership_scoped_shares')) return [[], []];
    if (sql.startsWith('UPDATE membership_scoped_shares') || sql.startsWith('UPDATE skill_evidence')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected query: ${sql}`);
  } };
  let audit = false;
  const dbGateway = { async withTransaction(callback) { return callback(tx); } };
  const auditWriter = {
    async record({ tx: auditTx, actionCode, actorUserId, organizationId }) {
      assert.equal(auditTx, tx);
      assert.equal(actorUserId, 7);
      assert.equal(organizationId, 3);
      assert.equal(actionCode, 'GROWTH_EVIDENCE_SHARE_REVOKED');
      audit = true;
    },
  };
  const coordinator = createAuthzTransactionCoordinator({ dbGateway, auditWriter, policyEvaluator: evaluateAuthorization });
  const service = createPersonalGrowthService({ dbGateway, coordinator, auditWriter });
  const result = await service.revokeEvidenceShare({ authContext: { userId: 7, tokenVersion: '1' }, userSkillId: '4', evidenceId: '12', payload: { orgId: orgPublicId } });
  assert.equal(result.visibility, 'private');
  assert.equal(audit, true);
  const shareLock = statements.find(({ sql }) => sql.includes('FROM membership_scoped_shares share'));
  assert.deepEqual(shareLock.params, ['4', 7, '12', 3, 7]);
  assert.equal(statements.some(({ sql }) => sql.startsWith("UPDATE skill_evidence SET visibility = 'private'")), true);
});

test('failed consent audit aborts the revoke transaction', async () => {
  const writes = [];
  let rollbacks = 0;
  const tx = { async execute(sql, params) {
    writes.push({ sql, params });
    if (sql.includes('SELECT id, status, org_scope_id, grantee_user_id, learning_journal_id FROM consent_records')) return [[{ id: 44, status: 'active', org_scope_id: 3, grantee_user_id: 9, learning_journal_id: 5 }], []];
    if (sql.startsWith('UPDATE consent_records')) return [{ affectedRows: 1 }, []];
    if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const service = createPersonalGrowthService({
    notifier: createFakeNotifier(),
    dbGateway: { async withTransaction(callback) { try { return await callback(tx); } catch (error) { rollbacks += 1; throw error; } } },
    auditWriter: { async record({ tx: auditTx }) { assert.equal(auditTx, tx); throw new Error('audit failure'); } },
  });
  await assert.rejects(service.revokeJournalConsent({ authContext: { userId: 7 }, consentId: '44' }), /audit failure/u);
  assert.equal(writes.some(({ sql }) => sql.startsWith('UPDATE consent_records')), true);
  assert.equal(rollbacks, 1);
});

test('shared journal access requires an active consent on the exact Org scope', async () => {
  const statements = [];
  const orgPublicId = '00000000-0000-4000-8000-000000000001';
  const tx = { async execute(sql, params) {
    statements.push({ sql, params });
    if (sql.includes('FROM organizations WHERE')) return [[{ id: 3, public_id: orgPublicId, status: 'approved' }], []];
    if (sql.includes('FROM users WHERE')) return [[{ id: 8, status: 'active', token_version: '1' }], []];
    if (sql.includes('FROM org_memberships WHERE')) return [[{ id: 30, organization_id: 3, user_id: 8, status: 'active', permission_version: '1' }], []];
    if (sql.includes('FROM membership_roles WHERE')) return [[{ role_code: 'instructor' }], []];
    if (sql.includes('FROM consent_records c')) return [[], []];
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const dbGateway = { async withTransaction(callback) { return callback(tx); } };
  const coordinator = createAuthzTransactionCoordinator({ dbGateway, auditWriter: { async record() {} }, policyEvaluator: evaluateAuthorization });
  const service = createPersonalGrowthService({ dbGateway, coordinator });
  await assert.rejects(service.getSharedJournal({ authContext: { userId: 8, tokenVersion: '1' }, organizationPublicId: orgPublicId, journalId: '44' }), { statusCode: 403, code: 'PRIVATE_JOURNAL_FORBIDDEN' });
  const consentQuery = statements.find(({ sql }) => sql.includes('FROM consent_records c'));
  assert.match(consentQuery.sql, /c\.status = 'active'/u);
  assert.deepEqual(consentQuery.params, [3, 8, '44']);
});

test('suspended organization blocks shared-journal access before consent data is read', async () => {
  const statements = [];
  const orgPublicId = '00000000-0000-4000-8000-000000000001';
  const tx = { async execute(sql) {
    statements.push(sql);
    if (sql.includes('FROM organizations WHERE')) return [[{ id: 3, public_id: orgPublicId, status: 'suspended' }], []];
    if (sql.includes('FROM users WHERE')) return [[{ id: 8, status: 'active', token_version: '1' }], []];
    if (sql.includes('FROM org_memberships WHERE')) return [[{ id: 30, organization_id: 3, user_id: 8, status: 'active', permission_version: '1' }], []];
    if (sql.includes('FROM membership_roles WHERE')) return [[{ role_code: 'instructor' }], []];
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const dbGateway = { async withTransaction(callback) { return callback(tx); } };
  const coordinator = createAuthzTransactionCoordinator({ dbGateway, auditWriter: { async record() {} }, policyEvaluator: evaluateAuthorization });
  const service = createPersonalGrowthService({ dbGateway, coordinator });
  await assert.rejects(service.getSharedJournal({ authContext: { userId: 8, tokenVersion: '1' }, organizationPublicId: orgPublicId, journalId: '44' }), { code: 'ORG_SUSPENDED', statusCode: 403 });
  assert.equal(statements.some((sql) => sql.includes('FROM consent_records')), false);
});

test('rejects an active Employer role before reading personal gap data', async () => {
  let readGoal = false;
  const tx = { async execute(sql) {
    if (sql.includes('FROM org_memberships om JOIN membership_roles')) return [[{ role_code: 'employer' }], []];
    if (sql.includes('FROM career_goals')) readGoal = true;
    return [[], []];
  } };
  const service = createPersonalGrowthService({ dbGateway: { async withTransaction(callback) { return callback(tx); } } });
  await assert.rejects(service.getGapAnalysis({ authContext: { userId: 7 } }), { statusCode: 403 });
  assert.equal(readGoal, false);
});
