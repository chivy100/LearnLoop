import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_MODERATION_DRAFT,
  clearModerationDraft,
  getModerationDraft,
  updateModerationDraft,
} from '../src/pages/moderation-drafts.js';

test('Moderation queue drafts are isolated by reportId', () => {
  let drafts = {};
  assert.deepEqual(getModerationDraft(drafts, 101), DEFAULT_MODERATION_DRAFT);
  assert.deepEqual(getModerationDraft(drafts, 102), DEFAULT_MODERATION_DRAFT);

  drafts = updateModerationDraft(drafts, 101, { action: 'remove' });
  drafts = updateModerationDraft(drafts, 101, { moderatorReason: 'Harassment in thread' });
  drafts = updateModerationDraft(drafts, 102, { moderatorReason: 'Off-topic spam' });

  assert.deepEqual(getModerationDraft(drafts, 101), {
    action: 'remove',
    moderatorReason: 'Harassment in thread',
  });
  assert.deepEqual(getModerationDraft(drafts, 102), {
    action: 'hide',
    moderatorReason: 'Off-topic spam',
  });
  assert.deepEqual(getModerationDraft(drafts, 103), DEFAULT_MODERATION_DRAFT);
  assert.deepEqual(DEFAULT_MODERATION_DRAFT, { action: 'hide', moderatorReason: '' });
});

test('Clearing a submitted report draft preserves other cards unsaved drafts', () => {
  let drafts = {};
  drafts = updateModerationDraft(drafts, 101, { action: 'dismiss', moderatorReason: 'False alarm' });
  drafts = updateModerationDraft(drafts, 102, { action: 'escalate', moderatorReason: 'Needs platform review' });

  const afterSubmit = clearModerationDraft(drafts, 101);
  assert.deepEqual(getModerationDraft(afterSubmit, 101), DEFAULT_MODERATION_DRAFT);
  assert.deepEqual(getModerationDraft(afterSubmit, 102), {
    action: 'escalate',
    moderatorReason: 'Needs platform review',
  });
  assert.equal(Object.hasOwn(afterSubmit, 101), false);
  assert.equal(clearModerationDraft(afterSubmit, 999), afterSubmit);
});
