import assert from 'node:assert/strict';
import test from 'node:test';
import { caseHistoryLine, caseStatusLabel } from '../src/features/support/case-status.js';

test('a withdrawn case is not shown as closed by a handler', () => {
  assert.equal(caseStatusLabel({ status: 'closed', withdrawn: true }), 'Người gửi đã rút');
  assert.equal(caseStatusLabel({ status: 'closed', withdrawn: false }), 'Đã đóng');
});

test('the history names staff and their role, and only the month for the sender', () => {
  assert.equal(
    caseHistoryLine({ fromStatus: 'assigned', toStatus: 'assigned', actorRole: 'org_admin', actorName: 'Lan', changedAt: '2026-12-20T03:00:00.000Z', displayPeriodBucket: '2026-12', reason: 'Đổi ca' }),
    `Phân công lại, Lan (Quản trị tổ chức), ${new Date('2026-12-20T03:00:00.000Z').toLocaleDateString('vi-VN')}, Đổi ca`,
  );
  assert.equal(
    caseHistoryLine({ fromStatus: null, toStatus: 'received', actorRole: 'learner', actorName: null, changedAt: null, displayPeriodBucket: '2026-12', reason: null }),
    'Đã tiếp nhận, Người gửi, Tháng 12/2026',
  );
});
