import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { nameClosedAccounts } from '../src/api/closed-accounts.js';
import { ORG_PAGES, mayOpenOrgPage, offersOrgPage, pageRefusal } from '../src/auth/page-access.js';
import { isFinalRefusal, isInputRefusal } from '../src/components/ui/display-hygiene.js';
import { soleChoice } from '../src/components/ui/sole-choice.js';
import { EN } from '../src/i18n/messages.en.js';
import { installNativeValidationMessages, nativeValidationMessage } from '../src/i18n/native-validation.js';
import { ERROR_MESSAGES_VI, localizeCanonicalError } from '../src/i18n/vi.js';

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
const read = (dir, pattern) => walk(fileURLToPath(new URL(dir, import.meta.url)))
  .filter((file) => pattern.test(file))
  .map((file) => ({ file: file.replaceAll('\\', '/'), source: fs.readFileSync(file, 'utf8') }));
const screens = read('../src', /\.jsx$/u);
const server = read('../../backend/src', /\.js$/u);

test('the required marker comes from the field, never from the label text', () => {
  for (const { file, source } of screens) assert.doesNotMatch(source, /\*'\)\}|\s\*<\/span>/u, file);
  assert.deepEqual(Object.keys(EN).filter((message) => /\*$/u.test(message.trim())), []);
});

test('every required control inside a field label has a leading span to carry the marker', () => {
  for (const { file, source } of screens) {
    for (const [label] of source.matchAll(/<label\b[^>]*className="field[\s\S]*?<\/label>/gu)) {
      if (!/<(?:input|select|textarea|Input)\b(?:=>|[^>])*?\srequired\b/u.test(label)) continue;
      const inner = label.slice(label.search(/>\s*(?=[<{])/u) + 1).trimStart();
      assert.match(inner, /^<span\b/u, `${file}: ${label.slice(0, 120)}`);
    }
  }
});

const field = (type, flags, extra = {}) => ({ tagName: 'INPUT', type, validity: { valid: false, ...flags }, ...extra });

test('refused fields are explained in the language of the app', () => {
  assert.equal(nativeValidationMessage(field('text', { valueMissing: true })), 'Vui lòng điền ô này.');
  assert.equal(nativeValidationMessage(field('checkbox', { valueMissing: true })), 'Vui lòng tích vào ô này để tiếp tục.');
  assert.equal(nativeValidationMessage(field('select-one', { valueMissing: true }, { tagName: 'SELECT' })), 'Vui lòng chọn một mục.');
  assert.equal(nativeValidationMessage(field('email', { typeMismatch: true })), 'Vui lòng nhập địa chỉ email hợp lệ.');
  assert.equal(nativeValidationMessage(field('number', { rangeOverflow: true }, { max: '100' })), 'Giá trị tối đa là 100.');
  assert.equal(nativeValidationMessage(field('date', { badInput: true })), 'Vui lòng nhập ngày hợp lệ.');
  assert.match(nativeValidationMessage(field('date', { rangeUnderflow: true }, { min: '2027-09-01' })), /^Chọn ngày từ 1\/9\/2027 trở đi\.$/);
  assert.match(nativeValidationMessage(field('date', { rangeOverflow: true }, { max: '2027-09-01' })), /^Chọn ngày từ 1\/9\/2027 trở về trước\.$/);
  assert.equal(nativeValidationMessage({ validity: { valid: true } }), '');
});

test('a replaced message never keeps a corrected field invalid', () => {
  const listeners = {};
  const root = { addEventListener: (name, run) => { listeners[name] = run; } };
  installNativeValidationMessages(root);
  const target = field('text', { valueMissing: true }, { custom: '', setCustomValidity(text) { this.custom = text; } });
  listeners.invalid({ target });
  assert.equal(target.custom, 'Vui lòng điền ô này.');
  listeners.input({ target });
  assert.equal(target.custom, '');
  listeners.invalid({ target });
  listeners.keydown({ key: 'Enter' });
  assert.equal(target.custom, '');
  listeners.invalid({ target });
  listeners.click({ target: {} });
  assert.equal(target.custom, '');
});

test('an action is chosen in advance only when it is the only one', () => {
  assert.equal(soleChoice(['approved']), 'approved');
  assert.equal(soleChoice(['suspended', 'disabled_pseudonymized']), '');
  assert.equal(soleChoice([]), '');
});

// Codes a person using the app can never meet: command-line tools, migrations, start-up settings, and
// notes attached to a row or a log instead of an error reply.
const NOT_SHOWN = new Set(['CONFLICT', 'AI_DATA', 'CLOUD', 'CYBER_QA', 'INVALID_TYPE', 'NOT_FOUND', 'ROLE_NOT_RECOGNIZED', 'SKILLS_NOT_RECOGNIZED', 'FORMULA_CELL', 'SUPPORT_PSEUDONYM_KEY_NOT_CONFIGURED']);

test('every error code the server can send to a screen has its own sentence', () => {
  const missing = new Set();
  for (const { file, source } of server) {
    if (/\/(?:cli|db)\//u.test(file)) continue;
    for (const [, first, second] of source.matchAll(/(?:\d{3},|\bconflict\()\s*'([A-Z][A-Z0-9_]{3,})'|\bcode:\s*'([A-Z][A-Z0-9_]{3,})'/gu)) {
      const code = first ?? second;
      if (!NOT_SHOWN.has(code) && !code.startsWith('BOOTSTRAP_') && !Object.hasOwn(ERROR_MESSAGES_VI, code)) missing.add(`${code} (${file.split('/src/').at(-1)})`);
    }
  }
  assert.deepEqual([...missing], []);
});

test('every reason for a refused change has its own sentence', () => {
  const general = localizeCanonicalError({ response: { status: 409, data: { error: { code: 'CONFLICT', message: '?' } } } });
  const reasons = server.flatMap(({ source }) => [...source.matchAll(/\bconflict\('([^']*\s[^']*)'/gu)].map((match) => match[1]));
  assert.ok(reasons.length > 5);
  for (const message of reasons) {
    assert.notEqual(localizeCanonicalError({ response: { status: 409, data: { error: { code: 'CONFLICT', message } } } }), general, message);
  }
});

test('a closed account is named in the language of the reader, and written content is left alone', () => {
  const reply = { data: { posts: [{ authorDisplayName: '[Deleted User]', body: '[Deleted User]' }], member: { email: '[Deleted]' } } };
  assert.deepEqual(nameClosedAccounts(reply), { data: { posts: [{ authorDisplayName: 'Tài khoản đã đóng', body: '[Deleted User]' }], member: { email: 'Không còn email' } } });
  assert.equal(reply.data.posts[0].authorDisplayName, '[Deleted User]');
  const untouched = { data: [{ displayName: 'Mai' }] };
  assert.equal(nameClosedAccounts(untouched), untouched);
});

const member = (roles, organizationStatus = 'approved') => ({ platformRoles: [], orgContexts: [{ organizationPublicId: 'org-1', organizationStatus, roles }] });

test('an employer is offered an organization page only once it is shared with them', () => {
  const employer = (sharedItems) => ({ roles: ['employer'], sharedItems });
  assert.equal(offersOrgPage('analytics', employer([])), false);
  assert.equal(offersOrgPage('improvements', employer([])), false);
  assert.equal(offersOrgPage('analytics', employer(['ORG_COMPARABLE_COHORT_PULSE'])), true);
  assert.equal(offersOrgPage('improvements', employer(['ORG_COMPARABLE_COHORT_PULSE'])), false);
  assert.equal(offersOrgPage('improvements', employer(['ORG_PUBLISHED_OUTCOMES'])), true);
  assert.equal(offersOrgPage('analytics', { roles: ['org_admin'] }), true);
  assert.equal(offersOrgPage('improvements', { roles: ['learner'] }), true);
});

test('a page opened by its address is refused exactly when the menu does not offer it', () => {
  const addresses = {
    pulses: '/support/pulses', feedback: '/support/feedback/new', cases: '/support/cases/c-1', evidence: '/reviews/evidence',
    journals: '/shared-journals/j-1', analytics: '/education/reports', improvements: '/education/you-said-we-did', proposals: '/education/proposals', admin: '/admin/audit-logs',
  };
  assert.deepEqual(Object.keys(addresses), Object.keys(ORG_PAGES));
  for (const role of ['learner', 'instructor', 'mentor', 'employer', 'org_admin']) {
    for (const [page, address] of Object.entries(addresses)) {
      const refused = pageRefusal(`/orgs/org-1${address}`, member([role])) !== null;
      assert.equal(refused, !mayOpenOrgPage(page, [role]), `${role} ${address}`);
      // The screen lists the roles a page is for; that list must match who really gets in.
      assert.equal(refused, !ORG_PAGES[page].roles.includes(role), `${role} ${address}`);
    }
  }
});

test('every organization and platform address in the app is covered by a rule', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const paths = [...app.matchAll(/path="(\/(?:orgs|platform-admin)\/[^"]+)"/gu)].map((match) => match[1]);
  assert.ok(paths.length > 15);
  for (const address of paths) {
    assert.ok(pageRefusal(address.replace(/:\w+/gu, 'org-1'), member([])), address);
  }
});

test('refusals name the reason: wrong role, not a member, or an unavailable organization', () => {
  assert.deepEqual(pageRefusal('/orgs/org-1/reviews/evidence', member(['org_admin'])), { reason: 'role', roles: ['instructor'] });
  assert.equal(pageRefusal('/orgs/org-2/admin/members', member(['org_admin'])).reason, 'not_member');
  assert.equal(pageRefusal('/orgs/org-1/admin/members', member(['org_admin'], 'suspended')).reason, 'org_unavailable');
  assert.equal(pageRefusal('/platform-admin/moderation', { platformRoles: ['platform_admin'] }).roles[0], 'platform_moderator');
  assert.equal(pageRefusal('/platform-admin/users', { platformRoles: ['platform_admin'] }), null);
  assert.equal(pageRefusal('/growth/profile', member([])), null);
});

test('retry is offered only when asking again can change the answer', () => {
  const reply = (status, code) => ({ response: { status, data: { error: { code } } } });
  assert.equal(isFinalRefusal(reply(403, 'FORBIDDEN')), true);
  assert.equal(isFinalRefusal(reply(404, 'RESOURCE_NOT_FOUND')), true);
  assert.equal(isFinalRefusal(reply(403, 'ROLE_CONTEXT_STALE')), false);
  assert.equal(isFinalRefusal(reply(503, 'SERVICE_UNAVAILABLE')), false);
  assert.equal(isFinalRefusal({ code: 'ERR_NETWORK' }), false);
  assert.equal(isInputRefusal(reply(409, 'DUPLICATE_RESOURCE')), true);
  assert.equal(isInputRefusal(reply(409, 'WATCHLIST_ITEM_EXISTS')), true);
  assert.equal(isInputRefusal(reply(422, 'VALIDATION_ERROR')), true);
  assert.equal(isInputRefusal(reply(409, 'RESOURCE_CONFLICT')), false);
  assert.equal(isInputRefusal({ code: 'ERR_NETWORK' }), false);
});

test('messages carry no internal numbers or technical words', () => {
  assert.deepEqual(Object.keys(EN).filter((message) => /#\{|UUID|idempotent|metadata|payload|\bBackend\b(?! 2027)/iu.test(message)), []);
});

test('searching again for the same name asks the server again, so a failed list can be reloaded', () => {
  const source = (name) => screens.find(({ file }) => file.endsWith(name)).source;
  assert.match(source('/RecipientPicker.jsx'), /\[orgId, term, turn, /u);
  assert.match(source('/GroupSuccessorPicker.jsx'), /const search = \(\) => \{ setTerm\(draft\.trim\(\)\); setAttempt\(/u);
});

test('pressing a control never changes its size or place, so the click is not lost', () => {
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
  const pressed = rules.filter(({ selector }) => selector.includes(':active'));
  assert.ok(pressed.length > 0);
  for (const { selector, body } of pressed) {
    assert.doesNotMatch(body, /(?:^|[;\s])(?:scale|transform|translate|rotate|zoom|width|height|inset|top|left|right|bottom|margin|padding|position|display)\s*:/u, selector);
  }
  // A link stretched over its card by ::after must also refuse the press filter, or its click area shrinks to the text.
  const exempt = pressed.filter(({ body }) => /filter:\s*none\s*!important/u.test(body)).map(({ selector }) => selector).join(',');
  const stretched = rules.filter(({ selector, body }) => /::after$/u.test(selector) && /content:\s*""/u.test(body) && /inset:\s*0\b/u.test(body)
    && !/pointer-events:\s*none/u.test(body) && /link|actions/u.test(selector));
  assert.ok(stretched.length >= 3);
  for (const { selector } of stretched) assert.ok(exempt.includes(`${selector.replace(/::after$/u, '')}:active`), selector);
  // Controls that share a card with a stretched link lie above it.
  for (const above of ['.button', '.ll-prov-wrap']) assert.ok(rules.some(({ selector, body }) => selector === `.ll-job-card ${above}` && /z-index:\s*[2-9]/u.test(body)), above);
  for (const { file, source } of screens) assert.doesNotMatch(source, /\bactive:(?:-?translate|scale|rotate|p[xytblr]?-|m[xytblr]?-)/u, file);
});
