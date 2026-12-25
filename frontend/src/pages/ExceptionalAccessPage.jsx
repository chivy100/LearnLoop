import { useState } from 'react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { exceptionalAccessApi } from '../api/exceptional-access.js';
import {
  AUDIENCE_LABELS,
  AUDIENCE_SCOPES,
  MAX_APPROVAL_REF_LENGTH,
  MAX_REASON_LENGTH,
  MIN_REASON_LENGTH,
  describeExceptionalAccessError,
  formatIdentityRevealDto,
  hasPlatformAdminRole,
  validateAudienceNarrowingForm,
  validateExceptionalAccessForm,
} from '../api/exceptional-access-model.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Alert from '../components/ui/alert.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import { t } from '../i18n/locale.js';
import PageHeader from '../components/ui/page-header.jsx';

const ACCOUNT_STATUS_LABELS = Object.freeze({
  pending_verification: t('Chờ xác minh email'),
  active: t('Đang hoạt động'),
  suspended: t('Đang tạm khóa'),
  disabled_pseudonymized: t('Đã vô hiệu hóa và ẩn danh'),
});

export default function ExceptionalAccessPage() {
  const { platformRoles } = useAuth();
  const isPlatformAdmin = hasPlatformAdminRole(platformRoles);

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

  const [audienceForm, setAudienceForm] = useState({
    caseRef: '',
    targetAudience: 'private_to_recipient',
    reason: '',
    currentPassword: '',
  });
  const [audienceErrors, setAudienceErrors] = useState({});
  const [audienceBusy, setAudienceBusy] = useState(false);
  const [audienceFailure, setAudienceFailure] = useState(null);
  const [audienceResult, setAudienceResult] = useState(null);

  if (!isPlatformAdmin) {
    return (
      <div className="grid gap-4">
        <PageHeader eyebrow={t('Quản trị nền tảng')} title={t('Truy xuất danh tính ngoại lệ')} titleId="support-audit-title" />
        <Alert variant="warning" role="alert">
          {t('Quyền truy cập bị hạn chế. Chỉ Quản trị viên nền tảng đang hoạt động mới có thể thực hiện truy xuất danh tính ngoại lệ hoặc thu hẹp phạm vi hiển thị phản hồi. Người xem kiểm toán, Kiểm duyệt viên nền tảng, Quản trị tổ chức, Giảng viên, Cố vấn, Nhà tuyển dụng và Người học đều không có quyền.')}
        </Alert>
      </div>
    );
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
    } catch (requestError) {
      setIdentityFailure({ raw: requestError, info: describeExceptionalAccessError(requestError) });
      setIdentityForm((current) => ({ ...current, currentPassword: '' }));
    } finally {
      setIdentityBusy(false);
    }
  }

  async function handleAudienceSubmit(event) {
    event.preventDefault();
    if (audienceBusy) return;
    setAudienceFailure(null);
    setAudienceResult(null);

    const validation = validateAudienceNarrowingForm(audienceForm);
    setAudienceErrors(validation.errors);
    if (!validation.valid) return;

    setAudienceBusy(true);
    try {
      const data = await exceptionalAccessApi.narrowAudience(validation.payload.caseRef, validation.payload.body);
      setAudienceResult(data);
      setAudienceForm((current) => ({ ...current, currentPassword: '' }));
    } catch (requestError) {
      setAudienceFailure({ raw: requestError, info: describeExceptionalAccessError(requestError) });
      setAudienceForm((current) => ({ ...current, currentPassword: '' }));
    } finally {
      setAudienceBusy(false);
    }
  }

  return (
    <div className="grid gap-6">
      <div className="grid gap-4">
        <PageHeader eyebrow={t('Quản trị nền tảng')} title={t('Truy xuất ngoại lệ & Thu hẹp phạm vi phản hồi')} titleId="support-audit-title" />
        <Alert variant="warning" role="note">
          <strong>{t('Thao tác nhạy cảm, được ghi lại.')}</strong>{' '}{t('Mỗi yêu cầu cần xác nhận mật khẩu và nêu rõ lý do ({MIN_REASON_LENGTH}–{MAX_REASON_LENGTH} ký tự). Mọi lần thực hiện đều được lưu vào nhật ký kiểm toán và không thể sửa hoặc xóa. Nếu hệ thống không ghi được nhật ký, thao tác sẽ bị hủy: không danh tính nào được tiết lộ và không dữ liệu nào bị thay đổi. Nội dung phản hồi, mật khẩu và mã phê duyệt của bạn không được lưu trong nhật ký.', { MIN_REASON_LENGTH, MAX_REASON_LENGTH })}
        </Alert>
      </div>

      <Card className="content-card" aria-labelledby="identity-access-heading">
        <h2 id="identity-access-heading">{t('Truy xuất danh tính ngoại lệ')}</h2>
        <p className="muted-copy mt-1">
          {t('Cần một mã phê duyệt dùng một lần, được cấp riêng cho đúng trường hợp này.')}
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
                <p><strong>{t('UUID người gửi:')}</strong> {identityResult.sender.publicId}</p>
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
            <span>{t('Mã trường hợp hỗ trợ (UUID)')}</span>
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
            <input name="exceptional_access_f2"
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

      <Card className="content-card" aria-labelledby="audience-narrowing-heading">
        <h2 id="audience-narrowing-heading">{t('Thu hẹp phạm vi hiển thị phản hồi')}</h2>
        <p className="muted-copy mt-1">
          {t('Chỉ cho phép thu hẹp một chiều: Công khai trong nhóm → Riêng tư tới người nhận → Chế độ ẩn danh. Nghiêm cấm mở rộng phạm vi hiển thị.')}
        </p>

        {audienceFailure && (
          <div className="mt-4">
            <CanonicalErrorAlert error={audienceFailure.raw} message={audienceFailure.info.message} />
          </div>
        )}

        {audienceResult && (
          <Alert variant="success" className="mt-4" role="status">
            {t('Trường hợp')}{' '}<strong>{audienceResult.caseRef}</strong>{' '}{t('đã được thu hẹp từ')}{' '}
            <strong>{AUDIENCE_LABELS[audienceResult.previousAudience] || audienceResult.previousAudience}</strong>{' '}{t('sang')}{' '}
            <strong>{AUDIENCE_LABELS[audienceResult.audienceScope] || audienceResult.audienceScope}</strong>.
          </Alert>
        )}

        <form className="mt-5 grid gap-4" onSubmit={handleAudienceSubmit} aria-busy={audienceBusy} noValidate>
          <label className="field">
            <span>{t('Mã trường hợp hỗ trợ (UUID)')}</span>
            <input name="exceptional_access_f5"
              className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5"
              type="text"
              autoComplete="off"
              required
              value={audienceForm.caseRef}
              onChange={(event) => setAudienceForm({ ...audienceForm, caseRef: event.target.value })}
            />
            {audienceErrors.caseRef && <span className="fine-print text-red-700">{audienceErrors.caseRef}</span>}
          </label>

          <label className="field">
            <span>{t('Phạm vi hiển thị đích')}</span>
            <select name="exceptional_access_f6"
              className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5"
              value={audienceForm.targetAudience}
              onChange={(event) => setAudienceForm({ ...audienceForm, targetAudience: event.target.value })}
            >
              {AUDIENCE_SCOPES.map((scope) => (
                <option key={scope} value={scope}>{AUDIENCE_LABELS[scope]}</option>
              ))}
            </select>
            {audienceErrors.targetAudience && <span className="fine-print text-red-700">{audienceErrors.targetAudience}</span>}
          </label>

          <label className="field">
            <span>{t('Lý do thu hẹp ({MIN_REASON_LENGTH}–{MAX_REASON_LENGTH} ký tự)', { MIN_REASON_LENGTH, MAX_REASON_LENGTH })}</span>
            <textarea name="exceptional_access_f7"
              className="min-h-24 w-full rounded-xl border border-hairline bg-surface p-3"
              minLength={MIN_REASON_LENGTH}
              maxLength={MAX_REASON_LENGTH}
              required
              value={audienceForm.reason}
              onChange={(event) => setAudienceForm({ ...audienceForm, reason: event.target.value })}
            />
            {audienceErrors.reason && <span className="fine-print text-red-700">{audienceErrors.reason}</span>}
          </label>

          <label className="field">
            <span>{t('Mật khẩu hiện tại (để xác nhận lại)')}</span>
            <input name="exceptional_access_f8"
              className="min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5"
              type="password"
              autoComplete="current-password"
              required
              value={audienceForm.currentPassword}
              onChange={(event) => setAudienceForm({ ...audienceForm, currentPassword: event.target.value })}
            />
            {audienceErrors.currentPassword && <span className="fine-print text-red-700">{audienceErrors.currentPassword}</span>}
          </label>

          <Button type="submit" disabled={audienceBusy}>
            {audienceBusy ? t('Đang cập nhật…') : t('Thu hẹp phạm vi hiển thị')}
          </Button>
        </form>
      </Card>
    </div>
  );
}
