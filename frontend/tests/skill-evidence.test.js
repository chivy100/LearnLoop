import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSkillEvidencePayload } from '../src/api/skill-evidence-model.js';
import { submitSkillEvidence } from '../src/api/skill-evidence-client.js';

const validInput = Object.freeze({
  title: 'Project work',
  evidenceType: 'github',
  description: 'My contribution.',
  evidenceUrl: 'https://example.test/project',
  completedOn: '2024-02-29',
});

test('evidence payload is URL-only, normalized, and private by default', () => {
  const built = buildSkillEvidencePayload({ ...validInput, title: ' Project work ', evidenceUrl: ' https://example.test/project ' });
  assert.deepEqual(built.errors, {});
  assert.deepEqual(built.payload, {
    title: 'Project work',
    evidenceType: 'github',
    description: 'My contribution.',
    evidenceUrl: 'https://example.test/project',
    completedOn: '2024-02-29',
    shareScope: 'private',
  });
});

test('evidence form rejects unsafe, malformed, credential-bearing and invalid date input', () => {
  for (const evidenceUrl of ['javascript:alert(1)', 'data:text/html,x']) {
    assert.ok(buildSkillEvidencePayload({ ...validInput, evidenceUrl }).errors.evidenceUrl);
  }
  for (const evidenceUrl of ['not a URL', 'https://user:pass@example.test/x']) {
    assert.ok(buildSkillEvidencePayload({ ...validInput, evidenceUrl }).errors.evidenceUrl);
  }
  assert.ok(buildSkillEvidencePayload({ ...validInput, completedOn: '2026-02-30' }).errors.completedOn);
  assert.ok(buildSkillEvidencePayload({ ...validInput, completedOn: '0001-01-01' }).errors.completedOn);
  assert.ok(buildSkillEvidencePayload({ ...validInput, title: ' ' }).errors.title);
  assert.ok(buildSkillEvidencePayload({ ...validInput, unexpected: 'verified' }).payload.unexpected === undefined);
});

test('evidence client uses the contract path and sends only its explicit payload', async () => {
  let call;
  const response = await submitSkillEvidence({
    post: async (...args) => {
      call = args;
      return { data: { data: { id: '12', reviewStatus: 'unreviewed', visibility: 'private' } } };
    },
  }, 'skill/id', { title: 'Project work', evidenceUrl: 'https://example.test/project', shareScope: 'private' });

  assert.equal(call[0], '/growth/skills/skill%2Fid/evidences');
  assert.deepEqual(call[1], { title: 'Project work', evidenceUrl: 'https://example.test/project', shareScope: 'private' });
  assert.deepEqual(response, { id: '12', reviewStatus: 'unreviewed', visibility: 'private' });
});
