import assert from 'node:assert/strict';
import test from 'node:test';
import { registerCatalogue, translate } from '../src/i18n/locale.js';
import { EN } from '../src/i18n/messages.en.js';
import { localizeContent, registerContent } from '../src/i18n/server-content.js';
import { CONTENT_EN } from '../src/i18n/content.en.js';
import { coverage, sourceFiles, translationKeys } from '../scripts/i18n-coverage.mjs';

registerCatalogue('en', EN);
registerContent(CONTENT_EN);

const placeholders = (text) => (text.match(/\{\w+\}/gu) || []).sort();

test('every interface message has an English text', () => {
  assert.deepEqual(coverage().missing, []);
});

test('English texts keep the placeholders of the Vietnamese message', () => {
  for (const [message, english] of Object.entries(EN)) {
    for (const text of typeof english === 'string' ? [english] : [english.one, english.other]) {
      assert.ok(text.trim(), message);
      assert.deepEqual(placeholders(text), placeholders(message), message);
    }
  }
});

test('the catalogue has no entry that the interface no longer uses', () => {
  const used = new Set(sourceFiles().flatMap(translationKeys));
  assert.deepEqual(Object.keys(EN).filter((key) => !used.has(key)), []);
});

test('plural entries follow the count', () => {
  assert.equal(translate('en', '{total} thành viên', { total: 1 }), '1 member');
  assert.equal(translate('en', '{total} thành viên', { total: 4 }), '4 members');
});

test('translation falls back to Vietnamese and fills placeholders', () => {
  assert.equal(translate('en', 'Đăng nhập'), 'Sign in');
  assert.equal(translate('vi', 'Đăng nhập'), 'Đăng nhập');
  assert.equal(translate('en', 'Chuỗi chưa dịch'), 'Chuỗi chưa dịch');
  assert.equal(translate('vi', 'Đã trả lời {done}/{total} câu', { done: 1, total: 3 }), 'Đã trả lời 1/3 câu');
});

test('server guide text is translated by exact match only', () => {
  const payload = { key: 'hint.workspace', steps: [{ title: 'Trung tâm hướng dẫn', note: 'Tên do người dùng đặt' }] };
  assert.deepEqual(localizeContent(payload, 'en'), { key: 'hint.workspace', steps: [{ title: 'Help center', note: 'Tên do người dùng đặt' }] });
  assert.equal(localizeContent(payload, 'vi'), payload);
});
