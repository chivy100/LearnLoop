import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SKILL_CHECK_CATALOG } from '../../backend/src/modules/growth/skill-check.catalog.js';
import { localizeQuiz } from '../src/i18n/content.vi.js';

test('every sentence of every self-check has a Vietnamese translation', () => {
  const sentences = DEFAULT_SKILL_CHECK_CATALOG.flatMap((check) => [check.title, ...check.questions.flatMap((question) => [question.prompt, question.studyTip, ...question.options.map((option) => option.label)])]);
  // A column type is written the same way in both languages.
  const missing = sentences.filter((sentence) => sentence !== 'DATE' && localizeQuiz(sentence, 'vi') === sentence);
  assert.deepEqual(missing, []);
  assert.equal(localizeQuiz(sentences[0], 'en'), sentences[0]);
});
