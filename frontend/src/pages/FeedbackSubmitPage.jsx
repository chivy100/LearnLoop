import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { feedbackApi } from '../api/feedback.js';
import { learningPulseApi } from '../api/learning-pulses.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button, { buttonStyles } from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import Input from '../components/ui/input.jsx';
import RecipientPicker, { useRecipients } from '../components/RecipientPicker.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import { t } from '../i18n/locale.js';
import { useUnsavedWarning } from '../components/use-unsaved-warning.js';
import { caseStatusLabel, shortCaseRef } from '../features/support/case-status.js';

// The stored value stays Vietnamese in every language, so reports count one concern once.
const TOPICS = Object.freeze([
  ['Nội dung bài giảng', t('Nội dung bài giảng')],
  ['Bài tập và đánh giá', t('Bài tập và đánh giá')],
  ['Tiến độ học tập', t('Tiến độ học tập')],
  ['Lịch học và lịch kiểm tra', t('Lịch học và lịch kiểm tra')],
  ['Công cụ và tài liệu học', t('Công cụ và tài liệu học')],
  ['Động lực và áp lực học tập', t('Động lực và áp lực học tập')],
]);
const OTHER = 'other';

const EMPTY_FORM = Object.freeze({ targetRecipientId: '', topic: '', body: '', disclosureConfirmed: false });

export default function FeedbackSubmitPage() {
  const { orgId } = useParams();
  // A check-in that asks for help brings its topic and note along; the sender still reviews and sends them.
  const { state: draft } = useLocation();
  const [form, setForm] = useState({ ...EMPTY_FORM, topic: String(draft?.topic ?? '').slice(0, 160), body: String(draft?.body ?? '') });
  const [otherTopic, setOtherTopic] = useState(() => Boolean(form.topic) && !TOPICS.some(([value]) => value === form.topic));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const lock = useRef(false);
  const [cohorts, setCohorts] = useState([]);
  const [cohortId, setCohortId] = useState(draft?.cohortId ?? '');
  const recipients = useRecipients(orgId, { cohortId });
  useUnsavedWarning(!result && Boolean(form.body.trim()));

  // One class needs no choice but is still named; with several the learner says which one.
  useEffect(() => {
    const controller = new AbortController();
    learningPulseApi.cohorts({ signal: controller.signal })
      .then((found) => {
        const here = found.filter((cohort) => cohort.organizationPublicId === orgId);
        setCohorts(here);
        setCohortId((current) => (here.length === 1 ? here[0].cohortId : (here.some((cohort) => cohort.cohortId === current) ? current : '')));
      })
      .catch((requestError) => { if (!controller.signal.aborted) setError(requestError); });
    return () => controller.abort();
  }, [orgId]);

  async function submit(event) {
    event.preventDefault();
    if (lock.current) return;
    if (cohorts.length > 1 && !cohortId) {
      setError(t('Vui lòng chọn khóa học liên quan.'));
      return;
    }
    if (!form.targetRecipientId.trim() || !form.topic.trim() || !form.body.trim() || !form.disclosureConfirmed) {
      setError(t('Vui lòng điền đầy đủ các trường bắt buộc và xác nhận thông báo quyền riêng tư.'));
      return;
    }
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      setResult(await feedbackApi.submit(orgId, {
        audienceScope: 'anonymous_mode',
        targetRecipientId: form.targetRecipientId.trim(),
        topic: form.topic.trim(),
        body: form.body,
        disclosureConfirmed: true,
        cohortId: cohortId || null,
      }));
    } catch (requestError) {
      setError(requestError);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 ll-page-reading ll-enter">
      <PageHeader
        eyebrow={t('Hỗ trợ học tập')}
        title={t('Gửi phản hồi an toàn')}
        description={t('Phản hồi được ẩn danh với người nhận; hệ thống chỉ giữ liên kết hạn chế để bạn theo dõi tiến độ xử lý.')}
        titleId="feedback-title"
        helpTo="/help"
      />

      <div className="rounded-2xl border border-teal-700/25 bg-info-soft/60 p-4 flex items-start gap-3 text-sm text-ink">
        <ShieldCheck size={18} className="mt-0.5 shrink-0 text-teal-800" aria-hidden="true" />
        <p className="leading-relaxed">
          {t('Người nhận và người xử lý không thấy danh tính của bạn. Đây không phải ẩn danh tuyệt đối: hệ thống giữ một liên kết hạn chế, và chỉ trong trường hợp lạm dụng nghiêm trọng, đe dọa an toàn hoặc yêu cầu pháp lý đã xác minh, quản trị viên nền tảng mới được truy xuất khi có phê duyệt độc lập; mỗi lần đều được ghi nhật ký. Cách hành văn cũng có thể vô tình tiết lộ danh tính.')}
        </p>
      </div>

      <Card className="content-card">
        <CanonicalErrorAlert error={error} />
        {result ? (
          <div className="notice" role="status">
            <p className="font-semibold">{t('Đã tiếp nhận phản hồi an toàn.')}</p>
            <p className="mt-1 text-sm">{t('Mã hồ sơ:')}{' '}<strong>{shortCaseRef(result.caseRef)}</strong><span className="ll-gap" />{t('Trạng thái: {status}.', { status: caseStatusLabel(result) })}</p>
            <p className="mt-1 text-sm">{t('Bạn có thể xem lại hồ sơ và câu trả lời bất cứ lúc nào trong mục "Phản hồi của tôi".')}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link className={buttonStyles()} to={`/me/feedback-cases?case=${encodeURIComponent(result.caseRef)}`}>{t('Xem phản hồi của tôi')}</Link>
              <Button variant="secondary" onClick={() => { setResult(null); setForm({ ...EMPTY_FORM }); }}>{t('Gửi phản hồi khác')}</Button>
            </div>
          </div>
        ) : (
          <form className="grid gap-4" onSubmit={submit} aria-busy={busy}>
            {draft?.fromCheckIn && (
              <p className="notice" role="status">{t('Check-in đã được lưu. Chưa có gì được gửi: hãy chọn người nhận, sửa nội dung nếu muốn rồi bấm gửi.')}</p>
            )}
            {cohorts.length === 1 && <p className="text-sm text-ink">{t('Khóa học: {name}', { name: cohorts[0].cohortName })}</p>}
            {cohorts.length > 1 && (
              <label className="field" htmlFor="feedback-cohort">
                <span>{t('Phản hồi này về khóa nào?')}</span>
                <select id="feedback-cohort" name="cohortId" required value={cohortId} onChange={(event) => setCohortId(event.target.value)}>
                  <option value="">{t('Chọn khóa học')}</option>
                  {cohorts.map((cohort) => <option key={cohort.cohortId} value={cohort.cohortId}>{cohort.cohortName}</option>)}
                </select>
              </label>
            )}
            <RecipientPicker
              id="feedback-recipient-id"
              recipients={recipients}
              valueKey="publicUserRef"
              value={form.targetRecipientId}
              onChange={(targetRecipientId) => setForm((current) => ({ ...current, targetRecipientId }))}
            />
            <label className="field" htmlFor="feedback-topic">
              <span>{t('Chủ đề')}</span>
              <select
                id="feedback-topic"
                name="topicChoice"
                required
                value={otherTopic ? OTHER : form.topic}
                onChange={(event) => {
                  const other = event.target.value === OTHER;
                  setOtherTopic(other);
                  setForm({ ...form, topic: other ? '' : event.target.value });
                }}
              >
                <option value="">{t('Chọn chủ đề')}</option>
                {TOPICS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                <option value={OTHER}>{t('Khác')}</option>
              </select>
            </label>
            {otherTopic && (
              <label className="field" htmlFor="feedback-topic-other">
                <span>{t('Ghi chủ đề của bạn')}</span>
                <Input
                  id="feedback-topic-other"
                  name="topic"
                  maxLength={160}
                  required
                  value={form.topic}
                  onChange={(event) => setForm({ ...form, topic: event.target.value })}
                />
              </label>
            )}
            <label className="field" htmlFor="feedback-body">
              <span>{t('Nội dung phản hồi')}</span>
              <textarea
                id="feedback-body"
                name="body"
                className="min-h-32"
                required
                value={form.body}
                onChange={(event) => setForm({ ...form, body: event.target.value })}
              />
            </label>
            <label className="flex items-start gap-3 rounded-xl bg-subtle p-3 text-sm text-ink" htmlFor="feedback-disclosure">
              <input
                id="feedback-disclosure"
                name="disclosureConfirmed"
                className="mt-1 size-4 accent-teal-700"
                type="checkbox"
                required
                checked={form.disclosureConfirmed}
                onChange={(event) => setForm({ ...form, disclosureConfirmed: event.target.checked })}
              />
              <span>{t('Tôi hiểu về cơ chế liên kết hạn chế và rủi ro tự tiết lộ danh tính qua nội dung văn bản.')}</span>
            </label>
            <div>
              <Button type="submit" disabled={busy}>{busy ? t('Đang gửi…') : t('Gửi phản hồi')}</Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
