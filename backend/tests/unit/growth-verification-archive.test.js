import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCreateEvidenceBody } from '../../src/modules/growth/evidence.schemas.js';
import { parseEvidencePatchBody, parseJournalBody, parseSkillPatchBody } from '../../src/modules/growth/growth.schemas.js';
import { marketSourceMetadataSchema } from '../../src/modules/market/source-governance.schemas.js';
import { isFutureCalendarDate, isPastCalendarDate } from '../../src/shared/date-helpers.js';
import { isInternalHost } from '../../src/shared/public-url.js';

const evidence = { title: 'Repo', evidenceType: 'github', evidenceUrl: 'https://github.com/example/repo' };

test('a link back into a private network is refused, a public one is not', () => {
  for (const host of ['localhost', 'app.localhost', 'intranet', 'nas.local', 'db.internal', '127.0.0.1', '10.1.2.3', '192.168.0.9', '172.16.5.5', '169.254.169.254', '[::1]', '[fd00::1]', '[::ffff:127.0.0.1]']) {
    assert.equal(isInternalHost(new URL(`http://${host}/x`).hostname), true, host);
  }
  for (const host of ['github.com', 'example.org', '8.8.8.8', '172.32.0.1', '[2606:4700::1111]']) {
    assert.equal(isInternalHost(new URL(`https://${host}/x`).hostname), false, host);
  }
  assert.throws(() => parseCreateEvidenceBody({ ...evidence, evidenceUrl: 'http://192.168.1.1/a' }), { code: 'INTERNAL_URL' });
  assert.equal(marketSourceMetadataSchema.shape.referenceUrl.safeParse('http://localhost:3000').success, false);
});

test('a finished piece of work cannot be dated in the future and a plan cannot start in the past', () => {
  const now = new Date('2026-12-28T03:00:00Z');
  assert.equal(isPastCalendarDate('2026-12-27', now), true);
  assert.equal(isPastCalendarDate('2026-12-28', now), false);
  assert.equal(isFutureCalendarDate('2026-12-28', now), false);
  assert.equal(isFutureCalendarDate('2026-12-29', now), true);
  assert.throws(() => parseCreateEvidenceBody({ ...evidence, completedOn: '2099-01-01' }), { code: 'DATE_IN_FUTURE' });
});

test('a journal entry of spaces is empty, and the archive switch stands alone', () => {
  assert.throws(() => parseJournalBody({ title: 'Day', body: '   \n ' }));
  assert.equal(parseJournalBody({ title: 'Day', body: '  kept as typed ' }).body, '  kept as typed ');
  assert.deepEqual(parseSkillPatchBody({ archived: true }), { archived: true });
  assert.throws(() => parseSkillPatchBody({ archived: true, proficiencyLevel: 'advanced' }));
  assert.throws(() => parseEvidencePatchBody({ archived: true, title: 'x' }));
});
