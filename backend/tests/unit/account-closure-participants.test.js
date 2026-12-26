import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createAccountLifecycleService } from '../../src/modules/identity/account-lifecycle.service.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';

const EVENT_ID = '22222222-2222-4222-8222-222222222222';

function createHarness({ participants = [], auditWriter = { record: async () => {} } } = {}) {
  const tx = { execute: async () => [[], []] };
  const state = { transactionCalls: 0, callbackError: null, txSeen: null };
  const dbGateway = {
    async withTransaction(callback) {
      state.transactionCalls += 1;
      state.txSeen = tx;
      try {
        return await callback(tx);
      } catch (error) {
        state.callbackError = error;
        throw error;
      }
    },
  };
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway,
    auditWriter,
    policyEvaluator: () => ({ allowed: true }),
    accountClosureParticipants: participants,
  });
  return { coordinator, state, tx };
}

function closureArgs(overrides = {}) {
  return {
    loadContext: async () => ({ user: { id: 10, status: 'active', tokenVersion: '1' } }),
    authzCriteria: { requiredPlatformRoles: ['platform_admin'] },
    action: async () => ({ accountClosureTransition: true, status: 'disabled_pseudonymized' }),
    accountClosure: { eventId: EVENT_ID, userId: '20', source: 'platform_admin' },
    auditEvent: {
      actionCode: 'ACCOUNT_DISABLED',
      targetType: 'user',
      targetRef: 'target-public-id',
    },
    ...overrides,
  };
}

test('closure participant runs after final transition and before audit on the coordinator transaction', async () => {
  const order = [];
  const { coordinator, tx } = createHarness({
    participants: [{
      name: 'community-closure',
      async execute(context) {
        order.push('participant');
        assert.equal(context.tx, tx);
        assert.deepEqual(context.closure, {
          eventId: EVENT_ID,
          userId: '20',
          source: 'platform_admin',
          communityOwnerSuccessors: [],
        });
        assert.equal(Object.isFrozen(context.closure), true);
        assert.equal(Object.isFrozen(context.closure.communityOwnerSuccessors), true);
        assert.equal(context.actorUserId, 10);
      },
    }],
    auditWriter: {
      async record({ tx: auditTx }) {
        order.push('audit');
        assert.equal(auditTx, tx);
      },
    },
  });

  const result = await coordinator.runAuthorizedTransaction(closureArgs());
  assert.equal(result.status, 'disabled_pseudonymized');
  assert.deepEqual(order, ['participant', 'audit']);
});

test('closure participant failure propagates and prevents audit', async () => {
  const participantFailure = new Error('participant failed');
  let auditCalled = false;
  const { coordinator, state } = createHarness({
    participants: [{ name: 'community-closure', execute: async () => { throw participantFailure; } }],
    auditWriter: { record: async () => { auditCalled = true; } },
  });

  await assert.rejects(coordinator.runAuthorizedTransaction(closureArgs()), (error) => error === participantFailure);
  assert.equal(auditCalled, false);
  assert.equal(state.callbackError, participantFailure);
  assert.equal(state.transactionCalls, 1);
});

test('closure participant is not invoked unless the action marks a final transition', async () => {
  let participantCalled = false;
  const { coordinator } = createHarness({
    participants: [{ name: 'community-closure', execute: async () => { participantCalled = true; } }],
  });

  await assert.rejects(
    coordinator.runAuthorizedTransaction(closureArgs({ action: async () => ({ status: 'active' }) })),
    (error) => error instanceof AppError && error.code === 'INTERNAL_ERROR',
  );
  assert.equal(participantCalled, false);
});

test('closure rejects malformed identity and retry-enabled transaction before opening DB transaction', async () => {
  const { coordinator, state } = createHarness();
  await assert.rejects(
    coordinator.runAuthorizedTransaction(closureArgs({ accountClosure: { eventId: 'bad', userId: '0', source: 'platform_admin' } })),
    (error) => error instanceof AppError && error.code === 'INTERNAL_ERROR',
  );
  await assert.rejects(
    coordinator.runAuthorizedTransaction(closureArgs({ retrySafe: true })),
    (error) => error instanceof AppError && error.code === 'INTERNAL_ERROR',
  );
  assert.equal(state.transactionCalls, 0);
});

test('closure participant names must be unique', () => {
  const dbGateway = { withTransaction: async () => {} };
  assert.throws(() => createAuthzTransactionCoordinator({
    dbGateway,
    auditWriter: { record: async () => {} },
    policyEvaluator: () => ({ allowed: true }),
    accountClosureParticipants: [
      { name: 'same', execute: async () => {} },
      { name: 'same', execute: async () => {} },
    ],
  }), /names must be unique/u);
});

test('multiple closure participants execute in registration order and roll back if later participant fails', async () => {
  const order = [];
  const participantTwoFailure = new Error('second participant failed');
  let auditCalled = false;
  const { coordinator, state, tx } = createHarness({
    participants: [
      {
        name: 'ep03-evidence-redaction',
        async execute(ctx) {
          order.push('first');
          assert.equal(ctx.tx, tx);
        },
      },
      {
        name: 'ep06-community-closure',
        async execute(ctx) {
          order.push('second');
          assert.equal(ctx.tx, tx);
          throw participantTwoFailure;
        },
      },
    ],
    auditWriter: { record: async () => { auditCalled = true; } },
  });

  await assert.rejects(coordinator.runAuthorizedTransaction(closureArgs()), (error) => error === participantTwoFailure);
  assert.deepEqual(order, ['first', 'second']);
  assert.equal(auditCalled, false);
  assert.equal(state.callbackError, participantTwoFailure);
});

test('non-closure transactions skip participants and preserve retrySafe 1213 deadlock retry', async () => {
  let participantCalls = 0;
  let attempts = 0;
  const { coordinator, state } = createHarness({
    participants: [{ name: 'closure-only', execute: async () => { participantCalls += 1; } }],
  });

  const result = await coordinator.runAuthorizedTransaction({
    loadContext: async () => ({ user: { id: 10, status: 'active', tokenVersion: '1' } }),
    authzCriteria: { requiredPlatformRoles: ['platform_admin'] },
    retrySafe: true,
    action: async () => {
      attempts += 1;
      if (attempts === 1) {
        const deadlock = new Error('deadlock');
        deadlock.errno = 1213;
        throw deadlock;
      }
      return { ok: true };
    },
  });

  assert.deepEqual(result, { ok: true });
  assert.equal(attempts, 2);
  assert.equal(state.transactionCalls, 2);
  assert.equal(participantCalls, 0);
});

test('fails closed if action marks accountClosureTransition without closure coordinator metadata', async () => {
  let participantCalls = 0;
  let auditCalled = false;
  const { coordinator } = createHarness({
    participants: [{ name: 'closure-only', execute: async () => { participantCalls += 1; } }],
    auditWriter: { record: async () => { auditCalled = true; } },
  });

  await assert.rejects(
    coordinator.runAuthorizedTransaction({
      loadContext: async () => ({ user: { id: 10, status: 'active', tokenVersion: '1' } }),
      authzCriteria: { requiredPlatformRoles: ['platform_admin'] },
      action: async () => ({ accountClosureTransition: true, status: 'disabled_pseudonymized' }),
      auditEvent: { actionCode: 'ACCOUNT_DISABLED', targetType: 'user', targetRef: 'target-public-id' },
    }),
    (error) => error instanceof AppError && error.statusCode === 500 && error.code === 'INTERNAL_ERROR',
  );
  assert.equal(participantCalls, 0);
  assert.equal(auditCalled, false);
});

test('defensively freezes registered closure participants against post-creation array mutation', async () => {
  const executed = [];
  const registered = [{ name: 'first', execute: async () => { executed.push('first'); } }];
  const { coordinator } = createHarness({ participants: registered });
  registered.push({ name: 'injected', execute: async () => { executed.push('injected'); } });

  await coordinator.runAuthorizedTransaction(closureArgs());
  assert.deepEqual(executed, ['first']);
});

test('closure normalizes, forwards, and deeply freezes communityOwnerSuccessors', async () => {
  const groupA = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
  const successorA = 'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB';
  const groupB = 'CCCCCCCC-CCCC-4CCC-8CCC-CCCCCCCCCCCC';
  const successorB = 'DDDDDDDD-DDDD-4DDD-8DDD-DDDDDDDDDDDD';
  const mutableSuccessors = [
    { groupPublicId: groupA, successorUserPublicId: successorA },
    { groupPublicId: groupB, successorUserPublicId: successorB },
  ];
  let seenClosure = null;
  const { coordinator } = createHarness({
    participants: [{
      name: 'ep06-community-closure',
      async execute({ closure }) {
        seenClosure = closure;
        assert.equal(Object.isFrozen(closure), true);
        assert.equal(Object.isFrozen(closure.communityOwnerSuccessors), true);
        assert.equal(Object.isFrozen(closure.communityOwnerSuccessors[0]), true);
        assert.equal(Object.isFrozen(closure.communityOwnerSuccessors[1]), true);
        assert.deepEqual(closure.communityOwnerSuccessors, [
          { groupPublicId: groupA.toLowerCase(), successorUserPublicId: successorA.toLowerCase() },
          { groupPublicId: groupB.toLowerCase(), successorUserPublicId: successorB.toLowerCase() },
        ]);
      },
    }],
  });

  await coordinator.runAuthorizedTransaction(closureArgs({
    accountClosure: {
      eventId: EVENT_ID,
      userId: '20',
      source: 'platform_admin',
      communityOwnerSuccessors: mutableSuccessors,
    },
  }));
  assert.ok(seenClosure);
  assert.equal(seenClosure.communityOwnerSuccessors.length, 2);
});

test('closure rejects invalid communityOwnerSuccessors before opening DB transaction', async () => {
  const groupA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const successorA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const invalidPayloads = [
    'not-an-array',
    [{ groupPublicId: 'not-a-uuid', successorUserPublicId: successorA }],
    [{ groupPublicId: groupA, successorUserPublicId: 'bad-uuid' }],
    [{ groupPublicId: groupA, successorUserPublicId: successorA, extra: true }],
    [
      { groupPublicId: groupA, successorUserPublicId: successorA },
      { groupPublicId: groupA.toUpperCase(), successorUserPublicId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
    ],
    Array.from({ length: 101 }, (_item, index) => ({
      groupPublicId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      successorUserPublicId: successorA,
    })),
  ];

  const { coordinator, state } = createHarness();
  for (const communityOwnerSuccessors of invalidPayloads) {
    await assert.rejects(
      coordinator.runAuthorizedTransaction(closureArgs({
        accountClosure: {
          eventId: EVENT_ID,
          userId: '20',
          source: 'platform_admin',
          communityOwnerSuccessors,
        },
      })),
      (error) => error instanceof AppError && error.statusCode === 500 && error.code === 'INTERNAL_ERROR',
    );
  }
  assert.equal(state.transactionCalls, 0);
});

test('closure propagates 409 GROUP_OWNER_SUCCESSOR_REQUIRED and skips audit for full rollback', async () => {
  const conflictError = new AppError({
    statusCode: 409,
    code: 'GROUP_OWNER_SUCCESSOR_REQUIRED',
    message: 'Sole group owner successor must be designated before closing account',
  });
  let auditCalled = false;
  const { coordinator, state } = createHarness({
    participants: [{
      name: 'ep06-community-closure',
      async execute() {
        throw conflictError;
      },
    }],
    auditWriter: {
      async record() {
        auditCalled = true;
      },
    },
  });

  await assert.rejects(
    coordinator.runAuthorizedTransaction(closureArgs()),
    (error) => error === conflictError && error.statusCode === 409 && error.code === 'GROUP_OWNER_SUCCESSOR_REQUIRED',
  );
  assert.equal(auditCalled, false);
  assert.equal(state.callbackError, conflictError);
  assert.equal(state.transactionCalls, 1);
});

test('account lifecycle forwards normalized communityOwnerSuccessors on closure, enforces 422 validation, and forces on selfDelete', async () => {
  const captured = [];
  const service = createAccountLifecycleService({
    coordinator: {
      async runAuthorizedTransaction(args) {
        captured.push(args.accountClosure);
        return { statusCode: 200, data: {} };
      },
    },
    verifyStepUp: async () => true,
  });

  const targetId = '11111111-1111-4111-8111-111111111111';
  const groupId = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
  const successorId = 'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB';

  await service.changeStatus({
    authContext: { userId: 1, tokenVersion: '1' },
    targetUserPublicId: targetId,
    status: 'disabled_pseudonymized',
    reason: 'Transfer and close',
    stepUpPassword: 'pw',
    communityOwnerSuccessors: [{ groupPublicId: groupId, successorUserPublicId: successorId }],
  });
  assert.deepEqual(captured[0].communityOwnerSuccessors, [
    { groupPublicId: groupId.toLowerCase(), successorUserPublicId: successorId.toLowerCase() },
  ]);
  assert.equal(Object.isFrozen(captured[0].communityOwnerSuccessors), true);

  await service.changeStatus({
    authContext: { userId: 1, tokenVersion: '1' },
    targetUserPublicId: targetId,
    status: 'suspended',
    reason: 'Suspend without successors',
    stepUpPassword: 'pw',
    communityOwnerSuccessors: [],
  });
  assert.equal(captured[1], null);

  await service.selfDelete({
    authContext: { userId: 2, tokenVersion: '1' },
    confirmation: true,
    currentPassword: 'pw',
    communityOwnerSuccessors: [{ groupPublicId: groupId, successorUserPublicId: successorId }],
  });
  assert.deepEqual(captured[2].communityOwnerSuccessors, []);

  for (const invalidCall of [
    { status: 'suspended', communityOwnerSuccessors: [{ groupPublicId: groupId, successorUserPublicId: successorId }] },
    { status: 'disabled_pseudonymized', communityOwnerSuccessors: [{ groupPublicId: groupId, successorUserPublicId: successorId }, { groupPublicId: groupId.toLowerCase(), successorUserPublicId: targetId }] },
    { status: 'disabled_pseudonymized', communityOwnerSuccessors: [{ groupPublicId: 'bad', successorUserPublicId: successorId }] },
  ]) {
    await assert.rejects(
      service.changeStatus({
        authContext: { userId: 1, tokenVersion: '1' },
        targetUserPublicId: targetId,
        reason: 'Invalid',
        stepUpPassword: 'pw',
        ...invalidCall,
      }),
      (error) => error instanceof AppError && error.statusCode === 422 && error.code === 'VALIDATION_ERROR',
    );
  }
  assert.equal(captured.length, 3);
});
