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

test('every action the audit API can return has a Vietnamese label and exact scope parity', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const service = read('../../backend/src/modules/trust-governance/audit-query.service.js');
  const page = read('../src/pages/AuditLogViewerPage.jsx');
  const extractArray = (src, name) => {
    const match = src.match(new RegExp(`export const ${name} = Object\\.freeze\\(\\[([\\s\\S]*?)\\]\\);`, 'u'));
    assert.ok(match, `Missing ${name}`);
    const spreadOrg = match[1].includes('...ORG_');
    const items = [...match[1].matchAll(/'([A-Z0-9_]+)'/g)].map((m) => m[1]);
    return { spreadOrg, items };
  };
  const beOrg = extractArray(service, 'ORG_ACTION_CODES').items;
  const feOrg = extractArray(page, 'ORG_AUDIT_ACTIONS').items;
  assert.deepEqual([...new Set(feOrg)].sort(), [...new Set(beOrg)].sort(), 'ORG audit action parity');

  const bePlatRaw = extractArray(service, 'PLATFORM_ACTION_CODES');
  const fePlatRaw = extractArray(page, 'PLATFORM_AUDIT_ACTIONS');
  const bePlat = bePlatRaw.spreadOrg ? [...new Set([...beOrg, ...bePlatRaw.items])] : bePlatRaw.items;
  const fePlat = fePlatRaw.spreadOrg ? [...new Set([...feOrg, ...fePlatRaw.items])] : fePlatRaw.items;
  assert.deepEqual([...new Set(fePlat)].sort(), [...new Set(bePlat)].sort(), 'PLATFORM audit action parity');

  for (const code of bePlat) {
    assert.match(page, new RegExp(`\\b${code}: t\\(`), code);
  }
});

test('every kind of subject an organization or platform event has is labelled', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const page = read('../src/pages/AuditLogViewerPage.jsx');
  const repository = read('../../backend/src/modules/trust-governance/trust-governance.repository.js');
  const named = [...repository.matchAll(/^ {2}WHEN '([a-z_]+)' THEN \(SELECT/gmu)].map((match) => match[1]);
  assert.ok(named.length > 15);
  for (const type of [...named, 'support_case', 'skill_evidence', 'consent_record', 'aggregate_snapshot', 'auth_session']) assert.match(page, new RegExp(`\\b${type}: `, 'u'), type);
});
