import { useState } from 'react';
import { useParams } from 'react-router-dom';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { buildSkillEvidencePayload } from '../api/skill-evidence-model.js';
import { skillEvidenceApi } from '../api/skill-evidence.js';
import { t } from '../i18n/locale.js';
import { githubLinkMismatch, localToday, savedWarnings } from '../features/growth/growth-shared.js';

const EVIDENCE_TYPES = Object.freeze([
  ['github', t('Kho mã nguồn / đóng góp GitHub')],
  ['portfolio', t('Portfolio cá nhân')],
  ['public_demo', t('Bản demo công khai')],
  ['external_document', t('Tài liệu bên ngoài')],
]);

export default function SkillEvidenceSubmissionPage() {
  const { userSkillId } = useParams();
  const [form, setForm] = useState({ title: '', evidenceType: '', description: '', evidenceUrl: '', completedOn: '' });
  const [errors, setErrors] = useState({});
  const [requestError, setRequestError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [warning, setWarning] = useState('');

  function setField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || submitted) return;
    const result = buildSkillEvidencePayload(form);
    setErrors(result.errors);
    setRequestError(null);
    if (Object.keys(result.errors).length) return;

    setBusy(true);
    try {
      setWarning(savedWarnings(await skillEvidenceApi.submit(userSkillId, result.payload)));
      setSubmitted(true);
    } catch (error) {
      setRequestError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 ll-page-reading ll-enter">
      <PageHeader
        eyebrow={t('Phát triển cá nhân')}
        title={t('Thêm minh chứng kỹ năng')}
        description={t('Gắn liên kết minh chứng cho kỹ năng của bạn. LearnLoop chỉ lưu liên kết và không tự động truy xuất nội dung bên ngoài.')}
        titleId="skill-evidence-title"
        helpTo="/help"
      />
      <Card className="content-card">
        <p className="fine-print mb-4">{t('Liên kết bên ngoài có thể yêu cầu đăng nhập hoặc thay đổi theo thời gian. Minh chứng mặc định ở trạng thái riêng tư.')}</p>
        <CanonicalErrorAlert error={requestError} />
        {submitted ? (
          <p className="notice" role="status">{t('Đã lưu minh chứng ở chế độ riêng tư. Minh chứng chưa được duyệt.')} {warning}</p>
        ) : (
          <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
            <label className="field">
              <span>{t('Tiêu đề')}</span>
              <Input required name="skill_evidence_submission_f1" value={form.title} maxLength={160} disabled={busy} aria-invalid={Boolean(errors.title)} aria-describedby={errors.title ? 'evidence-title-error' : undefined} onChange={(event) => setField('title', event.target.value)} />
              {errors.title && <small className="field-error" id="evidence-title-error">{errors.title}</small>}
            </label>
            <label className="field">
              <span>{t('Loại minh chứng')}</span>
              <select required name="skill_evidence_submission_f2" value={form.evidenceType} disabled={busy} aria-invalid={Boolean(errors.evidenceType)} onChange={(event) => setField('evidenceType', event.target.value)}>
                <option value="">{t('Chọn loại minh chứng')}</option>
                {EVIDENCE_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              {errors.evidenceType && <small className="field-error">{errors.evidenceType}</small>}
            </label>
            <label className="field">
              <span>{t('Liên kết minh chứng')}</span>
              <Input required name="skill_evidence_submission_f3" type="url" maxLength={500} inputMode="url" autoComplete="url" value={form.evidenceUrl} disabled={busy} aria-invalid={Boolean(errors.evidenceUrl)} aria-describedby={errors.evidenceUrl ? 'evidence-url-error' : 'evidence-url-help'} onChange={(event) => setField('evidenceUrl', event.target.value)} />
              <small id="evidence-url-help">{t('Sử dụng đường dẫn HTTP hoặc HTTPS. Hệ thống chỉ lưu URL mà không mở tự động.')}</small>
              {errors.evidenceUrl && <small className="field-error" id="evidence-url-error">{errors.evidenceUrl}</small>}
              {githubLinkMismatch(form.evidenceType, form.evidenceUrl) && <small className="text-warning">{t('Liên kết này không trỏ tới GitHub. Bạn vẫn lưu được, hoặc đổi loại minh chứng.')}</small>}
            </label>
            <label className="field">
              <span>{t('Mô tả (tùy chọn)')}</span>
              <textarea name="skill_evidence_submission_f4" value={form.description} maxLength={1000} rows={4} disabled={busy} aria-invalid={Boolean(errors.description)} aria-describedby={errors.description ? 'evidence-description-error' : undefined} onChange={(event) => setField('description', event.target.value)} />
              {errors.description && <small className="field-error" id="evidence-description-error">{errors.description}</small>}
            </label>
            <label className="field">
              <span>{t('Ngày hoàn thành (tùy chọn)')}</span>
              <Input name="skill_evidence_submission_f5" type="date" max={localToday()} value={form.completedOn} disabled={busy} aria-invalid={Boolean(errors.completedOn)} aria-describedby={errors.completedOn ? 'evidence-completed-error' : undefined} onChange={(event) => setField('completedOn', event.target.value)} />
              {errors.completedOn && <small className="field-error" id="evidence-completed-error">{errors.completedOn}</small>}
            </label>
            <Button type="submit" disabled={busy || submitted}>{busy ? t('Đang lưu…') : submitted ? t('Đã lưu') : t('Lưu minh chứng riêng tư')}</Button>
          </form>
        )}
      </Card>
    </div>
  );
}
