import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { canUseOrganizationPulses } from '../src/api/learning-pulse-access.js';
import { createLearningPulseService } from '../../backend/src/modules/support/learning-pulse.service.js';
import { evaluateAuthorization } from '../../backend/src/modules/trust-governance/permission-policy.js';

const ROLE_SETS = [
  ['learner'], ['instructor'], ['mentor'], ['org_admin'], ['employer'],
  ['instructor', 'learner'], ['mentor', 'org_admin'], [],
];

/** Capture the authorization criteria the real backend service asks for, without a database. */
async function backendCriteria(operation, organizationPublicId) {
  let captured;
  const service = createLearningPulseService({
    coordinator: { runAuthorizedTransaction: async ({ authzCriteria }) => { captured = authzCriteria; return {}; } },
    repository: { create() {}, list() {} },
  });
  await service[operation]({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationPublicId,
    input: operation === 'create' ? { needsHelp: false } : undefined,
  });
  return captured;
}

function backendAllows(criteria, roles) {
  try {
    evaluateAuthorization({
      ...criteria,
      user: { id: 1, status: 'active', tokenVersion: '1' },
      orgScope: {
        requestedOrgId: 1,
        organization: { id: 1, status: 'approved' },
        membership: { organizationId: 1, userId: 1, status: 'active', roles },
      },
    });
    return true;
  } catch (error) {
    assert.equal(error.code, 'FORBIDDEN');
    return false;
  }
}

test('organization pulses are offered to exactly the roles the backend accepts', async () => {
  for (const operation of ['list', 'create']) {
    const criteria = await backendCriteria(operation, 'org-public-id');
    for (const roles of ROLE_SETS) {
      assert.equal(canUseOrganizationPulses(roles), backendAllows(criteria, roles), `${operation} [${roles}]`);
    }
  }
  assert.equal(canUseOrganizationPulses(['LEARNER']), true);
  assert.equal(canUseOrganizationPulses(undefined), false);
});

test('personal pulses require no organization role', async () => {
  const criteria = await backendCriteria('list', null);
  assert.equal(criteria.requiredOrgRoles, undefined);
});

test('every organization pulse entry point is guarded and personal check-in stays unconditional', async () => {
  const read = (file) => fs.readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const [shell, dashboard, page] = await Promise.all([
    read('components/AppShell.jsx'),
    Promise.all(['pages/WorkspaceDashboardPage.jsx', 'features/dashboard/LearnerDashboard.jsx', 'features/dashboard/OrgAdminDashboard.jsx', 'features/dashboard/InstructorDashboard.jsx', 'features/dashboard/EmployerDashboard.jsx', 'features/dashboard/PlatformDashboard.jsx', 'features/dashboard/ActionRow.jsx'].map((file) => read(file))).then((parts) => parts.join('\n')),
    read('pages/LearningPulsePage.jsx'),
  ]);
  const count = (source, pattern) => (source.match(pattern) ?? []).length;

  // Desktop sidebar and mobile drawer.
  assert.equal(count(shell, /\/support\/pulses`/g), 2);
  assert.equal(count(shell, /\{canUseOrgPulses && (\(\s*)?<NavLink[^>]*\/support\/pulses`/g), 2);
  assert.equal(count(shell, /(?<!&& \(\s*)<NavLink[^>]*to="\/growth\/pulses"/g), 2);
  assert.equal(count(dashboard, /\/support\/pulses`/g), 1);
  assert.match(dashboard, /canUseOrganizationPulses\(activeContext\?\.roles\) && \(\s*<ActionRow to=\{`\/orgs\/\$\{encodedOrgId\}\/support\/pulses`\}/);
  // Direct URL: no API call, no form, canonical FORBIDDEN message.
  assert.match(page, /if \(deniedMessage\) \{\s*setLoading\(false\);\s*return;/);
  assert.match(page, /if \(deniedMessage\) \{\s*return \([\s\S]*<CanonicalErrorAlert message=\{deniedMessage\} \/>/);
  // Permission comes from the organization's membership roles, never personal or platform roles.
  assert.match(page, /canUseOrganizationPulses\(organizationContext\.roles\)/);
  assert.match(shell, /const activeRoles = \(activeContext\?\.roles \|\| \[\]\)[\s\S]*canUseOrganizationPulses\(activeRoles\)/);
  assert.doesNotMatch(page, /platformRoles/);
});
