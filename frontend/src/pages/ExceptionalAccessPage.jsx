import { useEffect, useRef, useState } from 'react';
import { exceptionalAccessApi } from '../api/exceptional-access.js';
import {
  MAX_APPROVAL_REF_LENGTH,
  MAX_REASON_LENGTH,
  MIN_REASON_LENGTH,
  describeExceptionalAccessError,
  formatIdentityRevealDto,
  validateExceptionalAccessForm,
} from '../api/exceptional-access-model.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Alert from '../components/ui/alert.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import { intlLocale, t } from '../i18n/locale.js';
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';
import PageHeader from '../components/ui/page-header.jsx';

const REQUEST_STATUS_LABELS = Object.freeze({
  pending: t('Đang chờ'),
  completed: t('Đã truy xuất'),
  declined: t('Đã từ chối'),
});

const ACCOUNT_STATUS_LABELS = Object.freeze({
  pending_verification: t('Chờ xác minh email'),
  active: t('Đang hoạt động'),
  suspended: t('Đang tạm khóa'),
  disabled_pseudonymized: t('Đã đóng (ẩn danh)'),
});

export default function ExceptionalAccessPage() {

  const [identityForm, setIdentityForm] = useState({
    caseRef: '',
    approvalRef: '',
    reason: '',
    currentPassword: '',
  });
  const [identityErrors, setIdentityErrors] = useState({});
  const [identityBusy, setIdentityBusy] = useState(false);
  const [identityFailure, setIdentityFailure] = useState(null);
  const [identityResult, setIdentityResult] = useState(null);

  const [requests, setRequests] = useState({ items: [], executorPublicId: null });
  const [requestsError, setRequestsError] = useState(null);
  const [declineNotice, setDeclineNotice] = useState('');
  const [declineId, setDeclineId] = useState(null);
  const [declineReason, setDeclineReason] = useState('');
  const [declineBusy, setDeclineBusy] = useState(false);
  const approvalInput = useRef(null);

  async function loadRequests() {
    setRequestsError(null);
    try {
      setRequests(await exceptionalAccessApi.listRequests());
    } catch (requestError) {
      setRequestsError(requestError);
    }
  }

  useEffect(() => { void loadRequests(); }, []);

  function useRequest(item) {
    setIdentityForm((current) => ({ ...current, caseRef: item.caseRef }));
    setIdentityResult(null);
    setIdentityFailure(null);
    setIdentityErrors({});
    approvalInput.current?.focus();
  }

  async function decline(event) {
    event.preventDefault();
    if (declineBusy) return;
    if (declineReason.trim().length < MIN_REASON_LENGTH) {
      setRequestsError(t('Lý do cần ít nhất {min} ký tự.', { min: MIN_REASON_LENGTH }));
      return;
    }
    setDeclineBusy(true);
    setRequestsError(null);
    setIdentityFailure(null);
    setDeclineNotice('');
    try {
      await exceptionalAccessApi.declineRequest(declineId, declineReason.trim());
      setDeclineNotice(t('Đã từ chối đề nghị.'));
      setDeclineId(null);
      setDeclineReason('');
      await loadRequests();
    } catch (requestError) {
      setRequestsError(requestError);
    } finally {
      setDeclineBusy(false);
    }
  }

  async function handleIdentitySubmit(event) {
    event.preventDefault();
    if (identityBusy) return;
    setIdentityFailure(null);
    setIdentityResult(null);

    const validation = validateExceptionalAccessForm(identityForm);
    setIdentityErrors(validation.errors);
    if (!validation.valid) return;

    setIdentityBusy(true);
    try {
      const data = await exceptionalAccessApi.accessIdentity(validation.payload.caseRef, validation.payload.body);
      setIdentityResult(formatIdentityRevealDto(data));
      setIdentityForm((current) => ({ ...current, approvalRef: '', currentPassword: '' }));
      await loadRequests();
    } catch (requestError) {
      setIdentityFailure({ raw: requestError, info: describeExceptionalAccessError(requestError) });
      setIdentityForm((current) => ({ ...current, currentPassword: '' }));
    } finally {
      setIdentityBusy(false);
    }
  }

  return (
    <div className="grid gap-6">
      <div className="grid gap-4">
        <PageHeader eyebrow={t('Quản trị nền tảng')} title={t('Truy xuất danh tính ngoại lệ')} titleId="support-audit-title" />
        <Alert variant="warning" role="note">
          <strong>{t('Thao tác nhạy cảm, được ghi lại.')}</strong>{' '}{t('Mỗi yêu cầu cần xác nhận mật khẩu và nêu rõ lý do ({MIN_REASON_LENGTH}–{MAX_REASON_LENGTH} ký tự). Mọi lần thực hiện đều được lưu vào nhật ký kiểm toán và không thể sửa hoặc xóa. Nếu hệ thống không ghi được nhật ký, thao tác sẽ bị hủy: không danh tính nào được tiết lộ và không dữ liệu nào bị thay đổi. Nội dung phản hồi, mật khẩu và mã phê duyệt của bạn không được lưu trong nhật ký.', { MIN_REASON_LENGTH, MAX_REASON_LENGTH })}
        </Alert>
      </div>

      <Card className="content-card" aria-labelledby="identity-requests-heading">
        <h2 id="identity-requests-heading">{t('Đề nghị từ người xử lý hồ sơ')}</h2>
        <ol className="muted-copy mt-2 grid gap-1 pl-5 list-decimal">
          <li>{t('Đọc lý do. Nếu không đủ căn cứ, hãy từ chối.')}</li>
          <li>{t('Nếu đủ, nhờ Người phê duyệt Bảo mật & Riêng tư (một người khác) cấp mã bằng công cụ riêng của họ, ngoài ứng dụng này.')}</li>
          <li>{t('Nhập mã đó vào biểu mẫu bên dưới, trong vòng 15 phút.')}</li>
        </ol>
        {requestsError && <div className="mt-3"><CanonicalErrorAlert error={requestsError} onRetry={() => { void loadRequests(); }} /></div>}
        {declineNotice && <p className="notice mt-3" role="status">{declineNotice}</p>}
        {requests.items.length === 0 ? (
          <p className="muted-copy mt-4" role="status">{t('Chưa có đề nghị nào.')}</p>
        ) : (
          <ul className="mt-4 grid gap-3 list-none p-0">
            {requests.items.map((item) => (
              <li key={item.id} className="rounded-xl border border-hairline bg-subtle p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong>{formatWorkspaceName(item.organizationName)}<span className="ll-gap" />{item.requesterName}</strong>
                  <span className="status-pill">{REQUEST_STATUS_LABELS[item.status] || item.status}</span>
                </div>
                <p className="fine-print mt-1 tabular-nums">{new Date(item.createdAt).toLocaleDateString(intlLocale())}</p>
                <p className="fine-print mt-1 font-mono break-all">{t('Mã hồ sơ: {ref}', { ref: item.caseRef })}</p>
                <p className="mt-2 whitespace-pre-wrap">{item.reason}</p>
                {item.declineReason && <p className="mt-1 text-text-secondary">{t('Lý do từ chối: {reason}', { reason: item.declineReason })}</p>}
                {item.status === 'pending' && (
                  <>
                    <p className="mt-3 text-text-secondary">{t('Người phê duyệt chạy lệnh này (đã điền sẵn hồ sơ và mã của bạn, chỉ thay tên của họ):')}</p>
                    <code className="mt-1 block overflow-x-auto rounded-lg border border-hairline bg-surface p-2 text-xs">
                      {`node --env-file=../.env src/cli/support-approval.js issue --case ${item.caseRef} --executor ${requests.executorPublicId} --approver <name>`}
                    </code>
                    {declineId === item.id ? (
                      <form className="mt-3 grid gap-2" onSubmit={decline}>
                        <label className="field" htmlFor={`decline-${item.id}`}>
                          <span>{t('Lý do từ chối ({MIN_REASON_LENGTH}–{MAX_REASON_LENGTH} ký tự)', { MIN_REASON_LENGTH, MAX_REASON_LENGTH })}</span>
                          <textarea id={`decline-${item.id}`} name={`decline_${item.id}`} className="min-h-20" required minLength={MIN_REASON_LENGTH} maxLength={MAX_REASON_LENGTH} value={declineReason} onChange={(event) => setDeclineReason(event.target.value)} />
                          <small className="text-muted">{t('Người đề nghị có thể đọc lý do này trên hồ sơ.')}</small>
                        </label>
                        <div className="flex gap-2">
                          <Button type="submit" disabled={declineBusy}>{t('Từ chối đề nghị')}</Button>
                          <Button type="button" variant="quiet" onClick={() => setDeclineId(null)}>{t('Hủy')}</Button>
                        </div>
                      </form>
                    ) : (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button type="button" onClick={() => useRequest(item)}>{t('Nhập mã phê duyệt')}</Button>
                        <Button type="button" variant="quiet" onClick={() => { setDeclineId(item.id); setDeclineReason(''); }}>{t('Từ chối đề nghị')}</Button>
                      </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="content-card" aria-labelledby="identity-access-heading">
        <h2 id="identity-access-heading">{t('Truy xuất danh tính')}</h2>
        <p className="muted-copy mt-1">
          {t('Cần một mã phê duyệt dùng một lần, được cấp riêng cho đúng trường hợp này. Trường hợp đến từ ngoài ứng dụng (ví dụ yêu cầu pháp lý) thì tự điền mã hồ sơ.')}
        </p>
        <p className="muted-copy mt-1">{t('Lý do bạn nhập được lưu trong nhật ký kiểm toán; không ghi nội dung phản hồi hay thông tin cá nhân vào lý do.')}</p>

        {identityFailure?.info?.isStoreUnavailable ? (
          <Alert variant="warning" className="mt-4" role="alert">
            <strong>{t('Dịch vụ tạm thời không khả dụng (503):')}</strong> {identityFailure.info.message}
          </Alert>
        ) : identityFailure ? (
          <div className="mt-4">
            <CanonicalErrorAlert error={identityFailure.raw} message={identityFailure.info.message} />
          </div>
        ) : null}

        {identityResult && (
          <Alert variant="info" className="mt-4" role="status">
            <p><strong>{t('Mã trường hợp:')}</strong> {identityResult.caseRef}</p>
            <p><strong>{t('Trạng thái liên kết:')}</strong> {identityResult.linkageStatus === 'active' ? t('Còn liên kết') : t('Không còn liên kết')}</p>
            {identityResult.sender ? (
              <div className="mt-2">
                <p><strong>{t('Mã người gửi:')}</strong> {identityResult.sender.publicId}</p>
                <p><strong>{t('Tên hiển thị:')}</strong> {identityResult.sender.displayName}</p>
                <p><strong>{t('Email:')}</strong> {identityResult.sender.email}</p>
                <p><strong>{t('Trạng thái tài khoản:')}</strong> {ACCOUNT_STATUS_LABELS[identityResult.sender.status] || identityResult.sender.status}</p>
              </div>
            ) : (
              <p className="mt-2">{t('Không tồn tại liên kết người gửi đang hoạt động cho trường hợp này.')}</p>
            )}
          </Alert>
        )}

        <form className="mt-5 grid gap-4" onSubmit={handleIdentitySubmit} aria-busy={identityBusy} noValidate>
          <label className="field">
            <span>{t('Mã hồ sơ hỗ trợ')}</span>
            <input name="exceptional_access_f1"
              className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5"
              type="text"
              autoComplete="off"
              required
              value={identityForm.caseRef}
              onChange={(event) => setIdentityForm({ ...identityForm, caseRef: event.target.value })}
            />
            {identityErrors.caseRef && <span className="fine-print text-red-700">{identityErrors.caseRef}</span>}
          </label>

          <label className="field">
            <span>{t('Mã phê duyệt dùng một lần')}</span>
            <input name="exceptional_access_f2" ref={approvalInput}
              className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5"
              type="text"
              autoComplete="off"
              maxLength={MAX_APPROVAL_REF_LENGTH}
              required
              value={identityForm.approvalRef}
              onChange={(event) => setIdentityForm({ ...identityForm, approvalRef: event.target.value })}
            />
            {identityErrors.approvalRef && <span className="fine-print text-red-700">{identityErrors.approvalRef}</span>}
          </label>

          <label className="field">
            <span>{t('Lý do truy xuất ({MIN_REASON_LENGTH}–{MAX_REASON_LENGTH} ký tự)', { MIN_REASON_LENGTH, MAX_REASON_LENGTH })}</span>
            <textarea name="exceptional_access_f3"
              className="min-h-24 w-full rounded-xl border border-hairline bg-surface p-3"
              minLength={MIN_REASON_LENGTH}
              maxLength={MAX_REASON_LENGTH}
              required
              value={identityForm.reason}
              onChange={(event) => setIdentityForm({ ...identityForm, reason: event.target.value })}
            />
            {identityErrors.reason && <span className="fine-print text-red-700">{identityErrors.reason}</span>}
          </label>

          <label className="field">
            <span>{t('Mật khẩu hiện tại (để xác nhận lại)')}</span>
            <input name="exceptional_access_f4"
              className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5"
              type="password"
              autoComplete="current-password"
              required
              value={identityForm.currentPassword}
              onChange={(event) => setIdentityForm({ ...identityForm, currentPassword: event.target.value })}
            />
            {identityErrors.currentPassword && <span className="fine-print text-red-700">{identityErrors.currentPassword}</span>}
          </label>

          <Button type="submit" disabled={identityBusy}>
            {identityBusy ? t('Đang xác minh…') : t('Yêu cầu truy xuất danh tính ngoại lệ')}
          </Button>
        </form>
      </Card>
    </div>
  );
}
