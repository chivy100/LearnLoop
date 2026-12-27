import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCommunityService } from '../../src/modules/community/community.service.js';

const ORG_PUBLIC_ID = '11111111-1111-4111-8111-111111111111';

test('an organization-only group can be created: the membership is locked with defined parameters', async () => {
  const tx = {
    async execute(sql, params = []) {
      // mysql2 refuses undefined bind parameters, so the fake does too.
      assert.ok(params.every((value) => value !== undefined), `undefined parameter in: ${sql}`);
      if (sql.startsWith('SELECT id, status, CAST(token_version')) return [[{ id: 7, status: 'active', token_version: '0' }]];
      if (sql.includes('FROM organizations')) return [[{ id: 3, public_id: ORG_PUBLIC_ID, status: 'approved' }]];
      if (sql.includes('FROM org_memberships')) return [[{ id: 9, user_id: 7, organization_id: 3, status: 'active', permission_version: '1' }]];
      if (sql.includes('FROM membership_roles')) return [[{ role_code: 'instructor' }]];
      if (sql.includes('FROM study_groups') && /name\s*=\s*\?/u.test(sql)) return [[]];
      if (sql.startsWith('SELECT id FROM study_groups')) return [[{ id: 21 }]];
      return [[]];
    },
  };
  const service = createCommunityService({
    dbGateway: { withConnection: async (fn) => fn(tx), withTransaction: async (fn) => fn(tx) },
    coordinator: {
      async runAuthorizedTransaction({ loadContext, lockAuthorizedResources, action }) {
        const loaded = await loadContext(tx);
        const liveContext = await lockAuthorizedResources({ tx, liveContext: loaded });
        return action({ tx, liveContext });
      },
    },
    auditWriter: { record: async () => {} },
  });

  const created = await service.createGroup({
    authContext: { userId: 7, tokenVersion: '0' },
    payload: { name: 'Org study', topic: 'SQL', visibility: 'org_restricted', organizationId: ORG_PUBLIC_ID, charterAcknowledged: true },
    requestId: 'request-1',
  });

  assert.equal(created.statusCode, 201);
  assert.equal(created.data.visibility, 'org_restricted');
});
