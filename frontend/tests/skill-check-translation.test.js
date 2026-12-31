import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SKILL_CHECK_CATALOG } from '../../backend/src/modules/growth/skill-check.catalog.js';
import { localizeQuiz } from '../src/i18n/content.vi.js';

test('every sentence of every self-check has a Vietnamese translation', () => {
  const sentences = DEFAULT_SKILL_CHECK_CATALOG.flatMap((check) => [check.title, ...check.questions.flatMap((question) => [question.prompt, question.studyTip, ...question.options.map((option) => option.label)])]);
  // Column types and pieces of code are written the same way in both languages.
  const code = new Set(['DATE', 'HAVING', 'WHERE', 'ORDER BY', 'LIMIT', 'column IS NULL', 'column = NULL', 'column == ""', 'column = 0', '0 === "0"', 'null === undefined', '0 == "0"', 'NaN === NaN']);
  const missing = sentences.filter((sentence) => !code.has(sentence) && localizeQuiz(sentence, 'vi') === sentence);
  assert.deepEqual(missing, []);
  assert.equal(localizeQuiz(sentences[0], 'en'), sentences[0]);
});
