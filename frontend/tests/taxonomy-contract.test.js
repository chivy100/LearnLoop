import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePublicTaxonomy } from '../src/api/taxonomy-contract.js';

test('canonical taxonomy contract returns active canonical roles and ignores deprecated roles', () => {
  const roles = validatePublicTaxonomy({
    roles: [
      { id: '4', code: 'backend-engineer', name: 'Backend Engineer', domainTrack: 'software_engineering', status: 'active' },
      { id: '5', code: 'old-role', name: 'Old Role', domainTrack: 'software_engineering', status: 'deprecated' },
    ], skills: [], aliases: [], requirements: [],
  });
  assert.deepEqual(roles.map(({ id }) => id), ['4']);
});

test('canonical taxonomy contract rejects missing collections and malformed active roles', () => {
  assert.throws(() => validatePublicTaxonomy({ roles: [] }), /response is invalid/u);
  assert.throws(() => validatePublicTaxonomy({ roles: [{ id: 'x', status: 'active' }], skills: [], aliases: [], requirements: [] }), /role is invalid/u);
});

test('canonical taxonomy contract accepts exact Market taxonomy.repository.js DTO shape', () => {
  const ep02Payload = {
    roles: [
      {
        id: '10',
        code: 'backend-engineer',
        name: 'Backend Engineer',
        domainTrack: 'se',
        status: 'active',
        replacedByRoleId: null,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
      {
        id: '11',
        code: 'legacy-role',
        name: 'Legacy Role',
        domainTrack: 'se',
        status: 'deprecated',
        replacedByRoleId: '10',
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
    ],
    skills: [
      {
        id: '20',
        code: 'nodejs-backend',
        name: 'Node.js Backend',
        category: 'backend',
        status: 'active',
        replacedBySkillId: null,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
    ],
    aliases: [],
    requirements: [{ canonicalRoleId: '10', canonicalSkillId: '20', importanceTier: 'core_required', weightPct: 40 }],
  };
  const roles = validatePublicTaxonomy(ep02Payload);
  assert.equal(roles.length, 1);
  assert.equal(roles[0].id, '10');
});

test('an AI suggestion names a career role, so its id is never used as the target skill', async () => {
  const { readFile } = await import('node:fs/promises');
  const page = await readFile(new URL('../src/pages/TaxonomyPage.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /targetSkillId:\s*String\(suggestion\.targetCanonicalId\)/u);
});
