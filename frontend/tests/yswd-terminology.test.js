import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERROR_MESSAGES_VI, GLOSSARY_VI, localizeValidationMessage } from '../src/i18n/vi.js';
import {
  PROPOSAL_STATES,
  PROPOSAL_STATE_LABELS,
  PROPOSAL_TRANSITIONS,
  YSWD_STATES,
  YSWD_STATE_LABELS,
  validateProposalCreate,
  validateProposalTransition,
  validateYswdInput,
} from '../src/api/education-model.js';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const CATALOG = fileURLToPath(new URL('../../backend/src/modules/onboarding/onboarding.catalog.js', import.meta.url));

test('every Vietnamese rendering of You Said-We Did uses the approved name', async () => {
  assert.equal(GLOSSARY_VI.yswd, 'Bạn nói – Chúng tôi thực hiện');
  const sources = (await fs.readdir(SRC, { recursive: true }))
    .filter((file) => /\.jsx?$/.test(file))
    .map((file) => path.join(SRC, file));
  let found = 0;
  for (const file of [...sources, CATALOG]) {
    const text = await fs.readFile(file, 'utf8');
    for (const [match] of text.matchAll(/Bạn nói\s*[–—-]\s*Chúng tôi[^'"`<{}]{0,20}/g)) {
      found += 1;
      assert.ok(match.startsWith(GLOSSARY_VI.yswd), `${path.basename(file)}: "${match}"`);
    }
  }
  // Mock adapter and backend catalog keep literal copy; both are covered by the loop above.
  assert.ok(found > 0);
});

test('desktop and mobile menus and validation take the name from the glossary', async () => {
  const shell = await fs.readFile(path.join(SRC, 'components/AppShell.jsx'), 'utf8');
  assert.equal((shell.match(/<span>\{GLOSSARY_VI\.yswd\}<\/span>/g) ?? []).length, 2);
  const { errors } = validateYswdInput({ summaryHeadline: 'x', status: 'invalid' });
  assert.ok(errors.status.includes(GLOSSARY_VI.yswd));
});

test('all four statuses have the approved Vietnamese labels and API values are unchanged', () => {
  assert.deepEqual([...YSWD_STATES], ['received', 'under_review', 'action_taken', 'not_implemented']);
  assert.deepEqual({ ...YSWD_STATE_LABELS }, {
    received: 'Đã tiếp nhận',
    under_review: 'Đang xem xét',
    action_taken: 'Đã xử lý',
    not_implemented: 'Chưa triển khai',
  });
});

// The proposals page is split into two boards; the contracts cover all of them.
const readProposalsUi = async () => (await Promise.all(['pages/ImprovementProposalsPage.jsx', 'features/proposals/ProposalBoard.jsx', 'features/proposals/YswdBoard.jsx', 'features/proposals/proposals-shared.jsx']
  .map((file) => fs.readFile(path.join(SRC, file), 'utf8')))).join('\n');

test('every YSWD validation message is Vietnamese', () => {
  const check = (input) => validateYswdInput({ summaryHeadline: 'x', ...input }).errors;
  const messages = [
    check({ summaryHeadline: '' }).summaryHeadline,
    check({ summaryHeadline: 'a'.repeat(201) }).summaryHeadline,
    check({ status: 'invalid' }).status,
    check({ status: 'action_taken' }).actionOrReason,
    check({ status: 'not_implemented' }).actionOrReason,
    check({ actionOrReason: 'a'.repeat(2001) }).actionOrReason,
    check({ cohortId: 'abc' }).cohortId,
    check({ improvementProposalId: '-1' }).improvementProposalId,
  ];
  assert.deepEqual(messages, [
    'Vui lòng nhập tiêu đề tóm tắt.',
    'Tiêu đề tóm tắt tối đa 200 ký tự.',
    `Vui lòng chọn trạng thái hợp lệ cho mục ${GLOSSARY_VI.yswd}.`,
    'Vui lòng nhập hành động hoặc lý do khi trạng thái là "Đã xử lý".',
    'Vui lòng nhập hành động hoặc lý do khi trạng thái là "Chưa triển khai".',
    'Hành động hoặc lý do tối đa 2000 ký tự.',
    'Mã nhóm so sánh phải là số nguyên dương.',
    'Mã đề xuất liên kết phải là số nguyên dương.',
  ]);
  for (const message of messages) assert.equal(localizeValidationMessage(message), message);
});

test('the YSWD board never prints a raw status and pages take the name from the glossary', async () => {
  const read = (file) => fs.readFile(path.join(SRC, file), 'utf8');
  const proposals = await readProposalsUi();
  assert.ok(!proposals.includes('|| item.status}'));
  assert.doesNotMatch(proposals, /Đã hành động|Không triển khai/);
  for (const file of ['pages/ImprovementProposalsPage.jsx', 'pages/EducationDashboardPage.jsx', 'pages/HelpReplayPage.jsx', 'components/AppShell.jsx']) {
    const text = await read(file);
    assert.ok(!text.includes(GLOSSARY_VI.yswd), `${file} must use GLOSSARY_VI.yswd`);
    assert.ok(text.includes('GLOSSARY_VI.yswd'), file);
  }
});

test('every proposal status the backend accepts has its Vietnamese label', async () => {
  const backend = await import('../../backend/src/modules/education/proposals.service.js');
  assert.deepEqual([...PROPOSAL_STATES], [...backend.PROPOSAL_STATES]);
  assert.deepEqual({ ...PROPOSAL_STATE_LABELS }, {
    draft: 'Bản nháp',
    under_review: 'Đang xem xét',
    approved: 'Đã phê duyệt',
    rejected: 'Đã từ chối',
    deferred: 'Tạm hoãn',
    in_progress: 'Đang triển khai',
    implemented: 'Đã triển khai',
    outcome_reviewed: 'Đã đánh giá kết quả',
  });
});

// Field names the product keeps in English (Cohort, Snapshot) may appear; sentences may not.
const ENGLISH = /\b(is|must|required|cannot|select|unknown|draft|review|approved|rejected|deferred|progress|implemented|outcome)\b|_/i;

test('proposal validation messages are Vietnamese for every status and transition', () => {
  const long = 'a'.repeat(2001);
  const messages = [
    ...Object.values(validateProposalCreate({}).errors),
    ...Object.values(validateProposalCreate({ title: long, problemSummary: long, evidenceSummary: long, cohortId: 'x', aggregateSnapshotId: 'x', ownerUserId: 'x' }).errors),
    ...Object.values(validateProposalTransition({ currentStatus: 'nope', nextStatus: 'nope', ownerUserId: 'x', decisionReason: long, implementationNote: long, outcomeSummary: long }).errors),
  ];
  for (const currentStatus of PROPOSAL_STATES) {
    for (const nextStatus of PROPOSAL_STATES) {
      messages.push(...Object.values(validateProposalTransition({ currentStatus, nextStatus }).errors));
    }
    for (const nextStatus of PROPOSAL_TRANSITIONS[currentStatus]) {
      assert.equal(validateProposalTransition({ currentStatus, nextStatus }).errors.status, undefined);
    }
  }
  assert.ok(messages.length > 40);
  for (const message of messages) assert.doesNotMatch(message, ENGLISH);
  assert.ok(ERROR_MESSAGES_VI.SUPPRESSED_COHORT_CANNOT_LINK);
});

test('the proposals page never prints a raw status or hard-codes a status name', async () => {
  const page = await readProposalsUi();
  assert.doesNotMatch(page, /\|\| (proposal\.status|nextStatus|updated\.status|item\.status)\}/);
  assert.doesNotMatch(page, /Nháp &rarr;|Đang rà soát|Đã duyệt|Bắt buộc khi (Từ chối|Đã)/);
});
