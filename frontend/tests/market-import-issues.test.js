import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectImportRowIssues,
  describeImportIssue,
  extractImportErrorDetails,
} from '../src/api/market-import-model.js';

// Every message the import backend can return, with the code and field it is sent with.
const SERVER_ISSUES = [
  ['REQUIRED_FIELD', 'title', 'Title is required', /Thiếu "Tiêu đề"/u],
  ['FIELD_TOO_LONG', 'title', 'Title exceeds 255 characters', /255 ký tự/u],
  ['STABLE_IDENTIFIER_REQUIRED', 'external_ref', 'A valid HTTP or HTTPS source URL is required as a stable identifier', /URL nguồn hợp lệ/u],
  ['FIELD_TOO_LONG', 'external_ref', 'Source URL exceeds 500 bytes', /500 ký tự/u],
  ['INVALID_TIMESTAMP', 'collected_at', 'Collected timestamp is invalid', /Thời điểm thu thập.*định dạng/u],
  ['INVALID_TIMESTAMP', 'source_published_at', 'Published timestamp is invalid', /Thời điểm nguồn đăng.*định dạng/u],
  ['DUPLICATE_CONFLICT', 'external_ref', 'Rows with the same source URL contain conflicting content', /nội dung khác nhau/u],
  ['DUPLICATE_IN_FILE', 'external_ref', 'Equivalent posting already appears earlier in this file', /phía trên/u],
  ['ROLE_NOT_RECOGNIZED', 'role', 'The role is not in the taxonomy; the posting is imported without a role', /Vai trò.*danh mục/u],
  ['SKILLS_NOT_RECOGNIZED', 'skills_raw', 'Some skills are not in the taxonomy; the posting is imported without them', /Kỹ năng.*danh mục/u],
  ['INVALID_CAREER_LEVEL', 'level', 'Level must match a supported V1 career level', /Cấp độ không hợp lệ/u],
  ['INVALID_TYPE', 'location', 'Field must be text', /"Địa điểm" phải là văn bản/u],
  ['FIELD_TOO_LONG', 'location', 'Field exceeds 120 characters', /120 ký tự/u],
  ['FIELD_TOO_LONG', 'description', 'Field exceeds 2000 characters', /2\.000 ký tự/u],
  ['CSV_MAPPING_INVALID', 'mapping', 'Mapping must be valid JSON', /Ánh xạ cột chưa hợp lệ/u],
  ['DUPLICATE_EXISTING_CONTENT_DIFFERS', 'external_ref', 'This source URL already exists with different posting content; existing data was not changed', /nội dung khác/u],
  ['DUPLICATE_EXISTING', 'external_ref', 'This source URL already exists; existing data was not changed', /đã có\. Dữ liệu cũ/u],
];

test('every server import issue is shown in Vietnamese and never as the server text', () => {
  for (const [code, field, message, expected] of SERVER_ISSUES) {
    const text = describeImportIssue({ code, field, message });
    assert.match(text, expected, `${code}/${field}`);
    assert.ok(!text.includes(message), `${code}/${field} leaks the server message`);
  }
});

test('an incomplete duplicate comparison says so', () => {
  const [issue] = collectImportRowIssues([{
    rowNumber: 3,
    status: 'duplicate_existing',
    contentComparisonComplete: false,
    errors: [{ code: 'DUPLICATE_EXISTING', field: 'external_ref', message: 'This source URL already exists; some mapped content could not be compared and existing data was not changed' }],
  }]);
  assert.match(issue.message, /không được đem ra so sánh/u);
  assert.equal(issue.code, 'DUPLICATE_EXISTING');
});

test('a length issue without a readable limit still has a Vietnamese message', () => {
  assert.match(describeImportIssue({ code: 'FIELD_TOO_LONG', field: 'title', message: 'too long' }), /quá giới hạn cho phép/u);
});

test('unknown issues show a safe message and keep their code for support', () => {
  const secret = 'SQLSTATE 23000: duplicate entry in table job_postings';
  const [row] = collectImportRowIssues([{ rowNumber: 1, errors: [{ code: 'SOMETHING_NEW', field: 'title', message: secret }] }]);
  const [detail] = extractImportErrorDetails({ response: { data: { error: { details: [{ message: secret }] } } } });
  for (const text of [row.message, detail.message]) {
    assert.match(text, /Dữ liệu chưa hợp lệ/u);
    assert.ok(!text.includes('SQLSTATE'));
  }
  assert.equal(row.code, 'SOMETHING_NEW');
});
