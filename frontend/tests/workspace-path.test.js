import assert from 'node:assert/strict';
import test from 'node:test';
import { mustLeavePage, orgIdFromPath } from '../src/features/workspace-path.js';

test('an organization page is left when another workspace is chosen', () => {
  assert.equal(orgIdFromPath('/orgs/org-a/admin/members'), 'org-a');
  assert.equal(orgIdFromPath('/app'), null);
  assert.equal(mustLeavePage('/orgs/org-a/admin/members', null), true);
  assert.equal(mustLeavePage('/orgs/org-a/admin/members', 'org-b'), true);
  assert.equal(mustLeavePage('/orgs/org-a/admin/members', 'org-a'), false);
  assert.equal(mustLeavePage('/growth/profile', null), false);
});

test('following the address switches workspace before the page sends its requests', async () => {
  const { readFile } = await import('node:fs/promises');
  const shell = await readFile(new URL('../src/components/AppShell.jsx', import.meta.url), 'utf8');
  assert.match(shell, /useLayoutEffect\(\(\) => \{\s*const pageOrg = orgIdFromPath/u);
  assert.match(shell, /pageOrg !== activeOrganizationPublicId/u);
});
