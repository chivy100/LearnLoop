import assert from 'node:assert/strict';
import test from 'node:test';
import { NOTIFICATION_EVENTS } from '../../src/modules/notifications/notification.catalog.js';
import { createNotificationService } from '../../src/modules/notifications/notification.service.js';
import { createAuthzTransactionCoordinator, rejectAfterAuthorizedAudit } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

const tx = {};

test('nobody is told about their own act, nobody twice, and an unknown recipient is skipped', async () => {
  const { notify, sent } = createFakeNotifier();
  await notify(tx, { event: 'ORG_MEMBER_REMOVED', to: [5, '5', 7, null], actorUserId: '7', organizationId: 3 });
  await notify(tx, { event: 'ORG_MEMBER_REMOVED', to: 7, actorUserId: 7 });
  await notify(tx, { event: 'ORG_MEMBER_REMOVED', to: null });
  assert.deepEqual(sent.map((one) => one.userIds), [['5']]);
});

test('a notice carries only what its event allows', async () => {
  const { notify } = createFakeNotifier();
  await assert.rejects(notify(tx, { event: 'JOURNAL_SHARED', to: 1, params: { ownerName: 'A person' } }), /cannot carry "ownerName"/u);
  await assert.rejects(notify(tx, { event: 'GROUP_JOIN_APPROVED', to: 1, params: { groupName: { nested: true } } }), /cannot carry/u);
  await assert.rejects(notify(tx, { event: 'SOMETHING_ELSE', to: 1 }), /Unknown notification event/u);
  for (const [event, { params }] of Object.entries(NOTIFICATION_EVENTS)) assert.equal(params.some((name) => /user|sender|reporter|actor|email|person/iu.test(name)), false, event);
});

test('a queue notice is written once until it is read', async () => {
  const { notify, sent } = createFakeNotifier();
  for (let n = 0; n < 3; n += 1) await notify(tx, { event: 'EVIDENCE_WAITING', to: [1, 2], subjectRef: 'org:3' });
  await notify(tx, { event: 'EVIDENCE_WAITING', to: [2, 4], subjectRef: 'org:3' });
  assert.deepEqual(sent.map((one) => one.userIds), [['1', '2'], ['4']]);
});

test('reading is bound to the signed-in account and pages by id', async () => {
  const calls = [];
  const rows = [5, 4, 3].map((id) => ({ id, event: 'ORG_MEMBER_REMOVED', params: '{}', createdAt: 'now', readAt: null, organizationPublicId: null }));
  const repository = {
    async list(_tx, query) { calls.push(['list', query]); return rows; },
    async markRead(_tx, query) { calls.push(['markRead', query]); },
    async deleteOld() {},
    async countUnread() { return { total: 1, latestId: '5' }; },
    async countCasesWaiting() { return []; },
    async countFeedbackUpdates() { return 2; },
    async hasSentFeedback() { return true; },
    async listOwnedProposalOrganizations() { return ['org-1']; },
  };
  const gateway = { withConnection: (work) => work(tx), withTransaction: (work) => work(tx) };
  const service = createNotificationService({ dbGateway: gateway, repository, senderRef: () => 'ref' });
  const page = await service.list({ authContext: { userId: 9 }, limit: 2 });
  assert.deepEqual([page.items.map((one) => one.id), page.pagination], [['5', '4'], { limit: 2, hasMore: true, nextBefore: '4' }]);
  assert.deepEqual(await service.markRead({ authContext: { userId: 9 }, ids: ['5'] }), { unread: 1, latestUnreadId: '5', feedbackUpdates: 2, casesWaiting: [], sentFeedback: true, proposalOrganizations: ['org-1'] });
  assert.ok(calls.every(([, query]) => query.userId === 9));
  await assert.rejects(service.summary({ authContext: null }), (error) => error.statusCode === 401);

  const noKey = createNotificationService({ dbGateway: gateway, repository, senderRef() { throw Object.assign(new Error('no key'), { code: 'SUPPORT_PSEUDONYM_KEY_NOT_CONFIGURED' }); } });
  assert.equal((await noKey.summary({ authContext: { userId: 9 } })).feedbackUpdates, 0);
});

test('an audited act outside an organization scope still names the organization it dealt with, refused or not', async () => {
  const recorded = [];
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway: { withTransaction: (work) => work(tx) },
    auditWriter: { async record({ tx: _tx, ...event }) { recorded.push([event.outcome, event.organizationId]); } },
    policyEvaluator: evaluateAuthorization,
  });
  const run = (action) => coordinator.runAuthorizedTransaction({
    loadContext: async () => ({ user: { id: '1', status: 'active', tokenVersion: '1', platformRoles: ['platform_admin'] } }),
    authzCriteria: { expectedTokenVersion: '1', requiredPlatformRoles: ['platform_admin'] },
    action,
    auditEvent: { requestId: null, actionCode: 'PLATFORM_ORG_STATUS_CHANGED', targetType: 'organization', targetRef: 'x', outcome: 'success', reasonText: null },
  });
  await run(async () => ({ data: null, auditOverrides: { organizationId: '20' } }));
  await assert.rejects(run(async () => rejectAfterAuthorizedAudit(new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'no' }), { outcome: 'denied', organizationId: '20' })), (error) => error.code === 'FORBIDDEN');
  await run(async () => ({ data: null }));
  assert.deepEqual(recorded, [['success', '20'], ['denied', '20'], ['success', null]]);
  await assert.rejects(run(async () => ({ data: null, auditOverrides: { organizationId: 'not-an-id' } })), (error) => error.statusCode === 500);
});
