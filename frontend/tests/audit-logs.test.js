import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAuditLogUrl } from '../src/api/audit-log-query.js';

test('audit viewer serializes only approved filters and pagination', () => {
  assert.equal(
    buildAuditLogUrl('/platform-admin/audit-logs', { dateFrom: '2026-12-01', dateTo: '2026-12-21', actionType: 'ORG_MEMBER_DIRECT_ASSIGNMENT', outcome: 'success', limit: 100, offset: 20, actorId: 'must-not-ship' }),
    '/platform-admin/audit-logs?dateFrom=2026-12-01&dateTo=2026-12-21&actionType=ORG_MEMBER_DIRECT_ASSIGNMENT&outcome=success&limit=100&offset=20',
  );
});

test('organization audit URL encodes path scope and omits empty filters', () => {
  assert.equal(buildAuditLogUrl('/orgs/org%2Fkey/audit-logs', { from: '', outcome: '', limit: 20, offset: 0 }), '/orgs/org%2Fkey/audit-logs?limit=20&offset=0');
});

test('every action the audit API can return has a Vietnamese label', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const service = read('../../backend/src/modules/trust-governance/audit-query.service.js');
  const page = read('../src/pages/AuditLogViewerPage.jsx');
  const codes = service.match(/'(?:AUTH|ACCOUNT|ORG|PLATFORM|SUPPORT|CLI)_[A-Z_]+'/g) ?? [];
  assert.ok(codes.length > 20);
  for (const code of new Set(codes.map((value) => value.slice(1, -1)))) {
    assert.match(page, new RegExp(`\\b${code}: t\\(`), code);
  }
});
