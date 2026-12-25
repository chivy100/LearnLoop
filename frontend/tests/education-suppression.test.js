import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeServerSuppressedCells,
  suppressAggregateCells,
} from '../src/features/education/suppression.js';

const cell = (id, count, similarityKey = 'program-a') => ({
  id,
  label: id,
  similarityKey,
  contributorIds: Array.from({ length: count }, (_, index) => `${id}-${index}`),
  value: count * 2,
});

test('primary suppression withholds cells below ten distinct contributors, including duplicate ids', () => {
  const [small, minimum] = suppressAggregateCells([
    { ...cell('small', 9), contributorIds: [...cell('small', 9).contributorIds, 'small-0'] },
    cell('minimum', 10, 'program-b'),
  ]);
  assert.equal(small.suppression, 'primary');
  assert.equal(small.value, null);
  assert.equal(minimum.suppressed, false);
  assert.equal(minimum.value, 20);
});

test('complementary suppression hides the smallest comparable cell when exactly one primary cell exists', () => {
  const rows = suppressAggregateCells([cell('small', 4), cell('medium', 12), cell('large', 30)]);
  assert.deepEqual(rows.map(({ id, suppression }) => [id, suppression]), [
    ['small', 'primary'], ['medium', 'complementary'], ['large', null],
  ]);
  assert.equal(rows[1].value, null);
});

test('multiple primary cells do not force extra suppression; dissimilar cohorts do not suppress one another', () => {
  const rows = suppressAggregateCells([cell('small-a', 3), cell('small-b', 6), cell('other-program', 20, 'program-b')]);
  assert.deepEqual(rows.map((row) => row.suppression), ['primary', 'primary', null]);
});

test('empty input is valid and learner/journal data is rejected', () => {
  assert.deepEqual(suppressAggregateCells([]), []);
  assert.throws(() => suppressAggregateCells([{ ...cell('bad', 10), journalText: 'private' }]), /must not contain learner or journal data/);
  assert.throws(() => suppressAggregateCells([{ ...cell('bad', 10), learnerId: 'private' }]), /must not contain learner or journal data/);
});

test('preSuppressed normalizer rejects raw contributorIds and nested forbidden privacy keys', () => {
  assert.throws(
    () => normalizeServerSuppressedCells([
      {
        id: '50',
        label: 'Alpha',
        value: 4.5,
        contributorIds: ['u1', 'u2'],
        suppressed: false,
        status: 'AVAILABLE',
        suppressionState: 'visible',
      },
    ]),
    /forbidden privacy field "contributorIds"/,
  );

  for (const nestedForbidden of [
    { email: 'a@b.test' },
    { notes: 'private note' },
    { learning_journals: [] },
    { body: 'raw feedback' },
    { public_id: 'uuid-1' },
    { sender_email: 'sender@b.test' },
    { target_recipient_user_id: 9 },
    { user_id: 5 },
    { learner_id: 7 },
    { privateNote: 'secret' },
    { privateNotes: ['secret'] },
    { rawFeedback: 'text' },
  ]) {
    assert.throws(
      () => normalizeServerSuppressedCells([
        {
          id: '50',
          label: 'Alpha',
          value: 4.2,
          suppressed: false,
          status: 'AVAILABLE',
          suppressionState: 'visible',
          metrics: { ...nestedForbidden },
        },
      ]),
      /forbidden privacy field/,
    );
  }
});

test('preSuppressed normalizer fails closed without explicit server-visible markers and valid distinct count', () => {
  const [missingMarkers, onlySuppressedFalse, lowDistinct, validVisible, validComp] = normalizeServerSuppressedCells([
    { id: '1', label: 'No markers', value: 4.5 },
    { id: '2', label: 'Partial marker', value: 4.5, suppressed: false },
    {
      id: '3',
      label: 'Low count',
      value: 4.5,
      distinctContributorsCount: 3,
      suppressed: false,
      status: 'AVAILABLE',
      suppressionState: 'visible',
    },
    {
      id: '4',
      label: 'Visible',
      value: 4.2,
      distinctContributorsCount: 14,
      suppressed: false,
      status: 'AVAILABLE',
      suppressionState: 'visible',
    },
    {
      id: '5',
      label: 'Complementary',
      value: 3.1,
      suppressed: true,
      suppression: 'complementary',
      suppressionState: 'complementary_suppressed',
      status: 'INSUFFICIENT_DATA',
    },
  ]);

  assert.equal(missingMarkers.suppressed, true);
  assert.equal(missingMarkers.value, null);
  assert.equal(onlySuppressedFalse.suppressed, true);
  assert.equal(onlySuppressedFalse.value, null);
  assert.equal(lowDistinct.suppressed, true);
  assert.equal(lowDistinct.value, null);
  assert.equal(validVisible.suppressed, false);
  assert.equal(validVisible.value, 4.2);
  assert.equal(validComp.suppressed, true);
  assert.equal(validComp.suppression, 'complementary');
  assert.equal(validComp.value, null);
});
