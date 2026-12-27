import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseCohortId } from '../../src/modules/support/cohort-choice.js';
import { createSenderFeedbackCaseService, createSupportCaseService } from '../../src/modules/support/support-case.service.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const REF = '55555555-5555-4555-8555-555555555555';
const AUTH = { userId: 9, tokenVersion: '1' };

test('a learner in several classes has to say which one; nobody can name a class that is not theirs', () => {
  const two = [{ cohortId: '3' }, { cohortId: '4' }];
  assert.equal(chooseCohortId([], null), null);
  assert.equal(chooseCohortId([{ cohortId: '3' }], null), '3');
  assert.equal(chooseCohortId(two, '4'), '4');
  for (const [cohorts, requested] of [[two, null], [two, '5'], [[], '3']]) {
    assert.throws(() => chooseCohortId(cohorts, requested), (error) => error.statusCode === 422 && error.details[0].field === 'cohortId');
  }
});

// Runs the service's own action against one case and records what it writes.
function scripted(supportCase, { roles = ['instructor'], ownCase = false, detail = null } = {}) {
  const writes = [];
  const repository = {
    listHandlerCases: async () => ({ rows: [] }),
    hasOwnCaseSenderRef: async () => ownCase,
    findHandlerCaseDetail: async () => detail,
    listCaseHistoryForHandler: async () => [{ toStatus: 'assigned', reason: null, internalNote: 'staff only' }],
    listCaseResponsesForHandler: async () => [],
    findLatestIdentityRequest: async () => ({ id: '1', status: 'pending' }),
    listPlatformAdminIds: async () => [],
    listSenderCases: async () => ({ rows: [] }),
    ...Object.fromEntries(['updateCaseStatusAndAssignee', 'insertCaseStatusHistory', 'insertHandlerCaseResponse', 'markCaseResponded',
      'updateCaseBySender', 'insertSenderCaseStatusHistory', 'insertSenderCaseResponse', 'insertIdentityRequest']
      .map((name) => [name, async (_tx, input) => { writes.push([name, input]); }])),
  };
  const coordinator = { async runAuthorizedTransaction(options) {
    return options.action({ tx: {}, liveContext: { supportCase, orgScope: { requestedOrgId: 20, membership: { roles } } } });
  } };
  return {
    writes,
    handler: createSupportCaseService({ coordinator, repository, senderRef: () => 'ref', notifier: { notify: async () => 0 } }),
    sender: createSenderFeedbackCaseService({ coordinator, repository, senderRef: () => 'ref' }),
  };
}

test('the sender may continue an answered case: it goes back in progress with their words, and no one else is named', async () => {
  const answered = scripted({ id: 4, status: 'responded', assigned_handler_user_id: 9 });
  const result = await answered.sender.verifyOrClose({ authContext: AUTH, caseRef: REF, action: 'reopen', message: 'I still do not follow.' });
  assert.deepEqual(result.data, { caseRef: REF, status: 'in_progress' });
  assert.deepEqual(answered.writes, [
    ['updateCaseBySender', { caseId: 4, status: 'in_progress', senderRating: null }],
    ['insertSenderCaseStatusHistory', { supportCaseId: 4, fromStatus: 'responded', toStatus: 'in_progress', reasonText: null }],
    ['insertSenderCaseResponse', { supportCaseId: 4, body: 'I still do not follow.' }],
  ]);
  await assert.rejects(answered.sender.verifyOrClose({ authContext: AUTH, caseRef: REF, action: 'reopen' }), (error) => error.statusCode === 422);
  for (const status of ['received', 'in_progress', 'verified', 'closed', 'rejected']) {
    const other = scripted({ id: 4, status, assigned_handler_user_id: 9 });
    await assert.rejects(other.sender.verifyOrClose({ authContext: AUTH, caseRef: REF, action: 'reopen', message: 'Again' }), (error) => error.statusCode === 409);
    assert.equal(other.writes.length, 0);
  }
});

test('a handler may answer again, and keeps a note that the sender never reads', async () => {
  const again = scripted({ id: 4, status: 'responded', assigned_handler_user_id: 9 });
  await again.handler.respond({ authContext: AUTH, organizationPublicId: ORG, caseRef: REF, body: 'One more thing.', internalNote: 'Ask the mentor.' });
  assert.deepEqual(again.writes.find(([name]) => name === 'insertCaseStatusHistory')[1], {
    supportCaseId: 4, fromStatus: 'responded', toStatus: 'responded', changedByUserId: 9, actorRoleLabel: 'instructor', internalNote: 'Ask the mentor.',
  });
});

test('ending a case needs words for the sender, apart from the staff note', async () => {
  const open = scripted({ id: 4, status: 'in_progress', assigned_handler_user_id: 9 });
  const end = (body) => open.handler.transition({ authContext: AUTH, organizationPublicId: ORG, caseRef: REF, nextStatus: 'rejected', ...body });
  await assert.rejects(end({ internalNote: 'Spam' }), (error) => error.statusCode === 422);
  await end({ reason: 'This is outside what the class covers.', internalNote: 'Third time this week.' });
  const step = open.writes.find(([name]) => name === 'insertCaseStatusHistory')[1];
  assert.equal(step.reasonText, 'This is outside what the class covers.');
  assert.equal(step.internalNote, 'Third time this week.');
});

test('asking who sent a feedback needs a real reason, one waiting request at a time, and never on one you sent', async () => {
  const reason = 'Threats against another learner in the text.';
  const ask = (service, text = reason) => service.handler.requestIdentity({ authContext: AUTH, organizationPublicId: ORG, caseRef: REF, reason: text });
  const item = { id: 4, status: 'in_progress', assigned_handler_user_id: 9 };
  await assert.rejects(ask(scripted(item), 'too short'), (error) => error.statusCode === 422);
  await assert.rejects(ask(scripted(item)), (error) => error.statusCode === 409);
  await assert.rejects(ask(scripted(item, { ownCase: true })), (error) => error.code === 'RECUSAL_REQUIRED');
});

test('staff notes and identity requests stay hidden from a staff member who sent the feedback', async () => {
  const detail = { id: 4, caseRef: REF, status: 'assigned', assignedHandlerUserId: 9, targetRecipientUserId: 9 };
  const read = (ownCase) => scripted(null, { detail, ownCase }).handler.detail({ authContext: AUTH, organizationPublicId: ORG, caseRef: REF });
  const staff = (await read(false)).data;
  assert.equal(staff.history[0].internalNote, 'staff only');
  assert.equal(staff.identityRequest.status, 'pending');
  const author = (await read(true)).data;
  assert.equal(author.history[0].internalNote, undefined);
  assert.equal(author.identityRequest, null);
});
