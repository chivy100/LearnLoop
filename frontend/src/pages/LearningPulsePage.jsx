import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { HeartPulse } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import { SkeletonCardList } from '../components/ui/skeleton.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import { learningPulseApi } from '../api/learning-pulses.js';
import { canUseOrganizationPulses } from '../api/learning-pulse-access.js';
import { intlLocale, t } from '../i18n/locale.js';
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';

const EMPTY_FORM = Object.freeze({ confidenceLevel: '', difficultyLevel: '', progressNote: '', difficultTopic: '', needsHelp: '' });
const CONFIDENCE_LABELS = ['', t('Chưa tự tin'), t('Hơi thiếu tự tin'), t('Khá tự tin'), t('Tự tin'), t('Rất tự tin')];

const DIFFICULTY_LABELS = ['', t('Rất dễ'), t('Dễ'), t('Vừa sức'), t('Khó'), t('Rất khó')];

function ScorePicker({ name, legend, labels, value, onChange }) {
  return (
    <fieldset className="field">
      <legend className="text-sm font-semibold text-ink mb-2">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {['', 1, 2, 3, 4, 5].map((score) => (
          <button
            key={score}
            type="button"
            className={`ll-pill-tab ${value === String(score) ? 'is-active' : ''}`}
            aria-pressed={value === String(score)}
            onClick={() => onChange(name, String(score))}
          >
            {score === '' ? t('Bỏ qua') : `${score} · ${labels[score]}`}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function ConfidenceDots({ level }) {
  if (level === null || level === undefined) {
    return <span className="status-pill">{t('Chưa ghi mức tự tin')}</span>;
  }
  return (
    <div className="inline-flex items-center gap-2">
      <div className="flex items-center gap-1" role="img" aria-label={t('Mức tự tin {level} trên 5', { level })}>
        {[1, 2, 3, 4, 5].map((dot) => (
          <span
            key={dot}
            className={`inline-block size-2.5 rounded-full ${dot <= level ? 'bg-teal-700' : 'bg-border'}`}
          />
        ))}
      </div>
      <span className="text-xs font-semibold text-teal-900 tabular-nums">{level}/5 · {CONFIDENCE_LABELS[level]}</span>
    </div>
  );
}

/** Asking for help never sends anything by itself: it opens the feedback form with the check-in filled in. */
function HelpLinks({ pulse, organizations }) {
  if (organizations.length === 0) {
    return <span>{t('Bạn chưa là học viên của tổ chức nào, nên chưa có người phụ trách để gửi yêu cầu.')}</span>;
  }
  const state = { topic: pulse.difficultTopic || '', body: pulse.progressNote || '' };
  return organizations.map((organization) => (
    <Link key={organization.organizationPublicId} className="mr-3 underline font-semibold" state={state} to={`/orgs/${encodeURIComponent(organization.organizationPublicId)}/support/feedback`}>
      {t('Gửi yêu cầu hỗ trợ tới {name}', { name: formatWorkspaceName(organization.name) })}
    </Link>
  ));
}

export default function LearningPulsePage({ scope = 'personal' }) {
  const { orgId } = useParams();
  const { orgContexts } = useAuth();
  const organizationPublicId = scope === 'organization' ? orgId : null;
  const organizationContext = orgContexts.find((context) => context.organizationPublicId === organizationPublicId);
  const helpOrganizations = orgContexts.filter((context) => (!organizationPublicId || context.organizationPublicId === organizationPublicId)
    && context.roles.some((role) => String(role).toLowerCase() === 'learner'));
  // Decided from the URL's organization membership only; personal or platform roles never count.
  let deniedMessage = null;
  if (scope === 'organization' && !organizationContext) {
    deniedMessage = t('Tổ chức này không nằm trong các ngữ cảnh khả dụng của bạn.');
  } else if (scope === 'organization' && !canUseOrganizationPulses(organizationContext.roles)) {
    deniedMessage = 'FORBIDDEN';
  }
  const [items, setItems] = useState([]);
  const list = useListQuery('submittedAt', 'desc');
  const [pagination, setPagination] = useState(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState('');
  const [helpPulse, setHelpPulse] = useState(null);

  const load = useCallback(async (signal) => {
    setLoading(true);
    setError(null);
    if (deniedMessage) {
      setLoading(false);
      return;
    }
    try {
      const result = await learningPulseApi.list(organizationPublicId, { signal, params: list.params });
      setPagination(result.pagination ?? null);
      setItems(Array.isArray(result.items) ? result.items : []);
    } catch (requestError) {
      if (!signal?.aborted) setError(requestError);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [deniedMessage, organizationPublicId, list.params]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    setMessage('');
  }

  async function submit(event) {
    event.preventDefault();
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setError(null);
    setMessage('');
    setHelpPulse(null);
    try {
      const created = await learningPulseApi.create({
        confidenceLevel: form.confidenceLevel === '' ? null : Number(form.confidenceLevel),
        difficultyLevel: form.difficultyLevel === '' ? null : Number(form.difficultyLevel),
        progressNote: form.progressNote === '' ? null : form.progressNote,
        difficultTopic: form.difficultTopic === '' ? null : form.difficultTopic,
        needsHelp: form.needsHelp === '' ? null : form.needsHelp === 'true',
      }, organizationPublicId);
      setItems((current) => [created, ...current]);
      setForm({ ...EMPTY_FORM });
      setMessage(t('Đã lưu lượt check-in học tập.'));
      if (created.needsHelp) setHelpPulse(created);
    } catch (requestError) {
      setError(requestError);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }

  if (deniedMessage) {
    return (
      <div className="grid gap-5 ll-enter">
        <PageHeader eyebrow={t('Hỗ trợ học tập')} title={t('Check-in học tập tổ chức')} titleId="pulse-title" helpTo="/help" />
        <Card className="content-card">
          <CanonicalErrorAlert message={deniedMessage} />
          <Link className="text-sm font-bold text-teal-700 underline" to="/growth/pulses">{t('Mở Check-in cá nhân')}</Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="grid gap-5 ll-enter">
      <PageHeader
        eyebrow={t('Hỗ trợ học tập')}
        title={scope === 'organization' ? t('Check-in học tập tổ chức') : t('Check-in học tập cá nhân')}
        description={t('{value} Mọi trường đều không bắt buộc; đây là tự ghi nhận tiến độ, không phải đánh giá năng lực xác thực.', { value: scope === 'organization' ? t('Ngữ cảnh tổ chức đang chọn.') : t('Không gian cá nhân.') })}
        titleId="pulse-title"
        helpTo="/help"
      />

      <Card className="content-card">
        <CanonicalErrorAlert error={error} onRetry={() => { void load(); }} />
        {message && <StatusNotice variant="success" onDismiss={() => setMessage('')}>{message}</StatusNotice>}

        {helpPulse && (
          <StatusNotice variant="info" onDismiss={() => setHelpPulse(null)}>
            {t('Bạn vừa ghi là cần hỗ trợ. Check-in không tự gửi cho ai.')}{' '}
            <HelpLinks pulse={helpPulse} organizations={helpOrganizations} />
          </StatusNotice>
        )}

        <form className="grid gap-4" onSubmit={submit} aria-busy={submitting}>
          <ScorePicker name="confidenceLevel" legend={t('Mức độ tự tin hiện tại (tùy chọn)')} labels={CONFIDENCE_LABELS} value={form.confidenceLevel} onChange={update} />
          <ScorePicker name="difficultyLevel" legend={t('Nội dung đang học khó đến mức nào? (tùy chọn)')} labels={DIFFICULTY_LABELS} value={form.difficultyLevel} onChange={update} />

          <label className="field" htmlFor="pulse-progress-note">
            <span>{t('Ghi chú tiến độ (tùy chọn)')}</span>
            <textarea id="pulse-progress-note" name="progressNote" className="min-h-24" placeholder={t('Bạn vừa hoàn thành hoặc hiểu rõ thêm điều gì?')} value={form.progressNote} onChange={(event) => update('progressNote', event.target.value)} />
          </label>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="field" htmlFor="pulse-difficult-topic">
              <span>{t('Chủ đề đang gặp khó khăn (tùy chọn)')}</span>
              <textarea id="pulse-difficult-topic" name="difficultTopic" className="min-h-20" value={form.difficultTopic} onChange={(event) => update('difficultTopic', event.target.value)} />
            </label>
            <label className="field" htmlFor="pulse-needs-help">
              <span>{t('Bạn có cần hỗ trợ thêm không? (tùy chọn)')}</span>
              <select id="pulse-needs-help" name="needsHelp" value={form.needsHelp} onChange={(event) => update('needsHelp', event.target.value)}>
                <option value="">{t('Không muốn chia sẻ')}</option>
                <option value="true">{t('Có, cần hỗ trợ')}</option>
                <option value="false">{t('Chưa cần lúc này')}</option>
              </select>
            </label>
          </div>
          {form.needsHelp === 'true' && (
            <p className="notice" role="status">
              {t('Lựa chọn này chỉ lưu vào lịch sử check-in, không tự gửi cho giảng viên. Sau khi lưu, bạn có thể gửi yêu cầu hỗ trợ với nội dung đã điền sẵn.')}
            </p>
          )}
          <div>
            <Button type="submit" disabled={submitting || Object.values(form).every((value) => String(value).trim() === '')}>{submitting ? t('Đang lưu…') : t('Lưu check-in')}</Button>
          </div>
        </form>
      </Card>

      <Card className="content-card" aria-labelledby="pulse-history-title" aria-live="polite">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 id="pulse-history-title" className="mt-0">{t('Lịch sử check-in')}</h2>
          {items.length > 0 && <span className="status-pill tabular-nums">{t('{length} lượt ghi nhận', { length: pagination?.total ?? items.length })}</span>}
        </div>
        <ListControls list={list} label={t('Tìm trong check-in')} sorts={[['submittedAt', t('Thời điểm gửi')], ['confidence', t('Mức tự tin')]]} pagination={pagination} />
        {loading ? (
          <SkeletonCardList count={2} />
        ) : items.length === 0 ? (
          <EmptyState
            compact
            icon={HeartPulse}
            title={list.q ? t('Không tìm thấy kết quả phù hợp') : t('Chưa có lượt check-in nào')}
            description={list.q ? t('Hãy thử từ khóa khác.') : t('Ghi nhanh mức độ tự tin hoặc chủ đề còn khó để tự theo dõi nhịp độ học tập theo thời gian.')}
          />
        ) : (
          <ol className="grid gap-3 list-none p-0">
            {items.map((item) => (
              <li className="rounded-xl border border-hairline bg-subtle p-4" key={item.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <ConfidenceDots level={item.confidenceLevel} />
                    {item.submittedAt && <time className="text-xs text-muted tabular-nums" dateTime={item.submittedAt}>{new Date(item.submittedAt).toLocaleDateString(intlLocale())}</time>}
                  </div>
                  {item.needsHelp !== null && (
                    <span className={`status-pill ${item.needsHelp ? 'status-candidate' : ''}`}>
                      {item.needsHelp ? t('Cần hỗ trợ') : t('Ổn định')}
                    </span>
                  )}
                </div>
                {item.progressNote && <p className="mt-2 text-sm whitespace-pre-wrap leading-relaxed text-ink">{item.progressNote}</p>}
                {item.difficultyLevel && <p className="mt-1.5 text-sm text-text-secondary">{t('Độ khó: {value}', { value: `${item.difficultyLevel}/5 · ${DIFFICULTY_LABELS[item.difficultyLevel]}` })}</p>}
                {item.difficultTopic && <p className="mt-1.5 text-sm text-text-secondary">{t('Chủ đề khó: {difficultTopic}', { difficultTopic: item.difficultTopic })}</p>}
                {item.needsHelp && <p className="mt-2 text-sm"><HelpLinks pulse={item} organizations={helpOrganizations} /></p>}
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
