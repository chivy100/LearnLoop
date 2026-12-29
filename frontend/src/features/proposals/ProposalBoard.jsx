import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader } from '../../components/ui/card.jsx';
import { intlLocale, t } from '../../i18n/locale.js';
import { GLOSSARY_VI } from '../../i18n/vi.js';
import { PROPOSAL_STATES, PROPOSAL_STATE_LABELS, REPORT_CATALOGUE, periodLabel, validateProposalCreate } from '../../api/education-model.js';
import Disclosure from '../../components/ui/disclosure.jsx';
import Input from '../../components/ui/input.jsx';
import Button from '../../components/ui/button.jsx';
import RecipientPicker, { useRecipients } from '../../components/RecipientPicker.jsx';
import SnapshotFigures from '../education/SnapshotFigures.jsx';
import { OWNER_PICKER_TEXT, ProposalSteps, STATUS_BADGE_STYLES, nextStepText } from './proposals-shared.jsx';

const SELECT = 'min-h-11 w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-ink';

export const snapshotName = (snapshot) => [REPORT_CATALOGUE[snapshot.reportCode]?.label ?? t('Báo cáo tổng hợp'), snapshot.cohortName || t('Toàn tổ chức'), periodLabel(snapshot.periodBucket), snapshot.savedAt ? t('lưu ngày {date}', { date: new Date(snapshot.savedAt).toLocaleDateString(intlLocale()) }) : null].filter(Boolean).join(', ');

/** What each button asks for before it is sent. A missing `status` means the call is not a status change. */
const ACTIONS = Object.freeze({
  submit: { label: t('Gửi duyệt'), status: 'under_review' },
  resubmit: { label: t('Gửi duyệt lại'), status: 'under_review' },
  approve: { label: t('Phê duyệt'), status: 'approved', owner: true },
  reject: { label: t('Từ chối'), status: 'rejected', field: 'decisionReason', fieldLabel: t('Lý do từ chối'), max: 500, quiet: true },
  defer: { label: t('Tạm hoãn'), status: 'deferred', field: 'decisionReason', fieldLabel: t('Lý do tạm hoãn'), max: 500, quiet: true },
  start: { label: t('Bắt đầu làm'), status: 'in_progress' },
  progress: { label: t('Ghi tiến độ'), field: 'noteText', fieldLabel: t('Đã làm được gì'), max: 1500 },
  complete: { label: t('Đã làm xong'), status: 'implemented', field: 'implementationNote', fieldLabel: t('Kết quả đã làm'), max: 1500 },
  review_outcome: { label: t('Đánh giá kết quả'), status: 'outcome_reviewed', field: 'outcomeSummary', fieldLabel: t('Nhận xét kết quả'), max: 1500 },
  change_owner: { label: t('Đổi người phụ trách'), owner: true, quiet: true },
});

function ActionForm({ action, proposal, owners, busy, onSubmit, onCancel }) {
  const spec = ACTIONS[action];
  const [text, setText] = useState('');
  const [ownerUserId, setOwnerUserId] = useState(action === 'approve' ? (proposal.ownerUserId ?? '') : '');
  const needsOwner = Boolean(spec.owner);
  const blocked = busy || (spec.field && !text.trim()) || (needsOwner && !ownerUserId);
  return (
    <form className="mt-3 grid gap-3 rounded-xl border border-hairline bg-canvas p-4" onSubmit={(event) => { event.preventDefault(); onSubmit(proposal, action, { text: text.trim(), ownerUserId }); }}>
      {needsOwner && (
        <RecipientPicker
          id={`proposal-${proposal.id}-owner`}
          recipients={owners}
          valueKey="userId"
          value={String(ownerUserId)}
          current={action === 'approve' && proposal.ownerUserId ? String(proposal.ownerUserId) : ''}
          onChange={setOwnerUserId}
          {...OWNER_PICKER_TEXT}
        />
      )}
      {spec.field && (
        <label className="field">
          <span>{spec.fieldLabel}</span>
          <textarea name={`proposal_${proposal.id}_${spec.field}`} className={SELECT} rows={3} required maxLength={spec.max} value={text} onChange={(event) => setText(event.target.value)} />
          {spec.field === 'decisionReason' && <small className="text-muted">{t('Người xem được đề xuất, gồm cả người phụ trách, đọc được lý do này.')}</small>}
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={blocked}>{spec.label}</Button>
        <Button type="button" variant="quiet" onClick={onCancel}>{t('Hủy')}</Button>
      </div>
    </form>
  );
}

/** An older proposal with no recorded author: two people who took no part in it each record a review. */
function LegacyReview({ proposal, disabled, onReview }) {
  const [reason, setReason] = useState('');
  const send = async (decision) => {
    await onReview(proposal.id, { decision, reason: reason.trim() });
    setReason('');
  };
  const blocked = disabled || !reason.trim();
  return (
    <div className="mt-3 grid gap-2 rounded-xl border border-hairline p-3 text-sm">
      <p>{t('Đề xuất này không rõ người viết nên cần hai người rà soát độc lập trước khi duyệt. Đã có {count}/2 lượt đồng ý.', { count: proposal.approvingReviews ?? 0 })}</p>
      <label className="field"><span>{t('Lý do')}</span><Input required name={`proposal_review_${proposal.id}`} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} disabled={disabled} /></label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={blocked} onClick={() => send('approve')}>{t('Đồng ý')}</Button>
        <Button type="button" variant="secondary" disabled={blocked} onClick={() => send('reject')}>{t('Không đồng ý')}</Button>
        <Button type="button" variant="quiet" disabled={blocked} onClick={() => send('recuse')}>{t('Tôi có xung đột lợi ích')}</Button>
      </div>
    </div>
  );
}

function ProposalCard({ proposal, owners, busy, onAction, onReview, boardPath }) {
  const [open, setOpen] = useState(null);
  const actions = (proposal.actions ?? []).filter((action) => ACTIONS[action]);
  const history = proposal.history ?? [];
  const texts = [
    [t('Vấn đề'), proposal.problemSummary],
    [t('Minh chứng bổ sung'), proposal.evidenceSummary],
    [t('Lý do quyết định'), proposal.decisionReason],
    [t('Kết quả đã làm'), proposal.implementationNote],
    [t('Nhận xét kết quả'), proposal.outcomeSummary],
  ].filter(([, value]) => value);
  return (
    <article className="rounded-xl border border-hairline bg-surface p-4" aria-labelledby={`proposal-${proposal.id}-title`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id={`proposal-${proposal.id}-title`} className="text-base font-bold text-ink">{proposal.title}</h3>
          <p className="mt-1 text-xs text-muted">
            {(proposal.cohortId ? proposal.cohortName || t('Một khóa') : t('Toàn tổ chức'))} <span className="ll-gap" />{t('Người phụ trách: {name}', { name: proposal.ownerName || t('Chưa phân công') })}
            {proposal.isOwner ? `, ${t('Bạn phụ trách')}` : ''}
          </p>
        </div>
        <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-bold ${STATUS_BADGE_STYLES[proposal.status] || STATUS_BADGE_STYLES.draft}`}>
          {PROPOSAL_STATE_LABELS[proposal.status] || t('Không xác định')}
        </span>
      </div>
      <ProposalSteps status={proposal.status} />
      <p className="mt-3 text-sm text-ink"><strong>{t('Việc tiếp theo:')}</strong> {nextStepText(proposal)}</p>

      <dl className="mt-3 grid gap-2 text-sm md:grid-cols-2">
        {texts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs font-bold text-muted">{label}</dt>
            <dd className="whitespace-pre-wrap">{value}</dd>
          </div>
        ))}
      </dl>

      {proposal.snapshot && (
        <div className="mt-3">
          <p className="mb-1 text-xs font-bold text-muted">{t('Số liệu gốc')}</p>
          <SnapshotFigures snapshot={proposal.snapshot} cohortName={proposal.cohortName} />
        </div>
      )}

      {history.length > 0 && (
        <div className="mt-3">
          <Disclosure label={t('Xem lịch sử ({count})', { count: history.length })} closeLabel={t('Ẩn lịch sử')} variant="quiet">
            <ol className="mt-2 space-y-1 text-sm">
              {history.map((entry, index) => (
                <li key={index} className="border-l-2 border-hairline pl-3">
                  <span className="text-xs text-muted">{[entry.at ? new Date(entry.at).toLocaleString(intlLocale()) : null, entry.authorName, entry.previousStatus === entry.status ? t('Ghi tiến độ') : PROPOSAL_STATE_LABELS[entry.status]].filter(Boolean).join(', ')}</span>
                  {/* Notes the system writes itself say nothing the line above does not. */}
                  {!/^(Transitioned to |Proposal created)/.test(entry.note ?? '') && <span className="block">{entry.note}</span>}
                </li>
              ))}
            </ol>
          </Disclosure>
        </div>
      )}

      {actions.includes('complete') || actions.includes('start') ? null : proposal.isOwner && proposal.status === 'under_review' && (
        <p className="mt-2 text-xs text-muted">{t('Bạn là người phụ trách nên không tự duyệt đề xuất này.')}</p>
      )}
      {proposal.actions?.includes('review') && <LegacyReview proposal={proposal} disabled={busy} onReview={onReview} />}

      <div className="mt-3 flex flex-wrap gap-2">
        {actions.map((action) => (
          <Button
            key={action}
            type="button"
            variant={ACTIONS[action].quiet ? 'quiet' : 'secondary'}
            disabled={busy}
            aria-expanded={ACTIONS[action].field || ACTIONS[action].owner ? open === action : undefined}
            onClick={() => {
              if (ACTIONS[action].field || ACTIONS[action].owner) setOpen(open === action ? null : action);
              else onAction(proposal, action, {});
            }}
          >
            {ACTIONS[action].label}
          </Button>
        ))}
        {boardPath && (proposal.status === 'implemented' || proposal.status === 'outcome_reviewed') && (
          <Link className="ll-inline-action-link" to={`${boardPath}?proposal=${encodeURIComponent(proposal.id)}`}>{t('Công bố trên bảng {yswd}', { yswd: GLOSSARY_VI.yswd })}</Link>
        )}
      </div>
      {open && actions.includes(open) && (
        <ActionForm key={open} action={open} proposal={proposal} owners={owners} busy={busy} onCancel={() => setOpen(null)} onSubmit={async (...args) => { if (await onAction(...args)) setOpen(null); }} />
      )}
    </article>
  );
}

function CreateForm({ cohorts, snapshots, owners, busy, needsCohort, initialSnapshot, onCreate, onCancel }) {
  const [form, setForm] = useState({ title: '', problemSummary: '', evidenceSummary: '', cohortId: initialSnapshot?.cohortId ?? '', aggregateSnapshotId: initialSnapshot?.id ?? '', ownerUserId: '' });
  const [errors, setErrors] = useState({});
  const snapshot = snapshots.find((item) => item.id === form.aggregateSnapshotId) ?? null;
  const set = (field) => (event) => setForm((previous) => ({ ...previous, [field]: event.target.value }));
  const usable = needsCohort ? snapshots.filter((item) => item.cohortId) : snapshots;
  async function submit(event) {
    event.preventDefault();
    const check = validateProposalCreate(form);
    const found = { ...check.errors };
    if (needsCohort && !form.cohortId) found.cohortId = t('Vui lòng chọn khóa.');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const payload = { title: form.title.trim(), problemSummary: form.problemSummary.trim() };
    if (form.evidenceSummary.trim()) payload.evidenceSummary = form.evidenceSummary.trim();
    if (form.cohortId) payload.cohortId = Number(form.cohortId);
    if (form.aggregateSnapshotId) payload.aggregateSnapshotId = Number(form.aggregateSnapshotId);
    if (form.ownerUserId) payload.ownerUserId = Number(form.ownerUserId);
    await onCreate(payload);
  }
  return (
    <form className="mt-3 grid gap-4 rounded-xl border border-hairline bg-canvas p-4 md:grid-cols-2" onSubmit={submit} noValidate>
      <label className="field md:col-span-2">
        <span>{t('Số liệu gốc')}</span>
        <select name="proposal_snapshot" className={SELECT} value={form.aggregateSnapshotId} onChange={(event) => { const next = snapshots.find((item) => item.id === event.target.value); setForm((previous) => ({ ...previous, aggregateSnapshotId: event.target.value, cohortId: next ? next.cohortId ?? '' : previous.cohortId })); }}>
          <option value="">{t('Không gắn số liệu')}</option>
          {usable.map((item) => <option key={item.id} value={item.id}>{snapshotName(item)}</option>)}
        </select>
        <small>{t('Số liệu được lưu từ trang Phân tích giáo dục.')}</small>
      </label>
      {snapshot && <div className="md:col-span-2"><SnapshotFigures snapshot={snapshot} cohortName={snapshot.cohortName} /></div>}
      <label className="field md:col-span-2">
        <span>{t('Tiêu đề')}</span>
        <Input required name="proposal_title" maxLength={200} value={form.title} onChange={set('title')} />
        {errors.title && <small className="text-red-800">{errors.title}</small>}
      </label>
      <label className="field md:col-span-2">
        <span>{t('Vấn đề cần cải tiến')}</span>
        <textarea required name="proposal_problem" className={SELECT} rows={3} maxLength={2000} value={form.problemSummary} onChange={set('problemSummary')} />
        {errors.problemSummary && <small className="text-red-800">{errors.problemSummary}</small>}
      </label>
      <label className="field md:col-span-2">
        <span>{snapshot ? t('Minh chứng bổ sung (tùy chọn)') : t('Minh chứng')}</span>
        <textarea required={!snapshot} name="proposal_evidence" className={SELECT} rows={2} maxLength={2000} value={form.evidenceSummary} onChange={set('evidenceSummary')} />
        {errors.evidenceSummary && <small className="text-red-800">{errors.evidenceSummary}</small>}
      </label>
      <label className="field">
        <span>{needsCohort ? t('Khóa') : t('Khóa (tùy chọn)')}</span>
        <select name="proposal_cohort" className={SELECT} disabled={Boolean(snapshot?.cohortId)} value={form.cohortId} onChange={set('cohortId')}>
          <option value="">{needsCohort ? t('Chọn khóa') : t('Toàn tổ chức')}</option>
          {cohorts.map((cohort) => <option key={cohort.id} value={cohort.id}>{cohort.name}</option>)}
        </select>
        {errors.cohortId && <small className="text-red-800">{errors.cohortId}</small>}
      </label>
      <div className="md:col-span-2">
        <RecipientPicker id="proposal-new-owner" recipients={owners} valueKey="userId" value={form.ownerUserId} onChange={(ownerUserId) => setForm((previous) => ({ ...previous, ownerUserId }))} required={false} {...OWNER_PICKER_TEXT} />
      </div>
      <div className="flex flex-wrap gap-2 md:col-span-2">
        <Button type="submit" disabled={busy}>{t('Tạo đề xuất nháp')}</Button>
        <Button type="button" variant="quiet" onClick={onCancel}>{t('Hủy')}</Button>
      </div>
    </form>
  );
}

export default function ProposalBoard({
  organizationId, busy, capabilities, needsCohort, cohorts, snapshots, initialSnapshot, createOpen, setCreateOpen,
  onCreate, onAction, onReview, proposals, filter, setFilter, boardPath,
}) {
  const owners = useRecipients(organizationId, { enabled: capabilities.canMutateProposals, purpose: 'proposal_owner' });
  return (
    <Card className="p-5 sm:p-6" aria-labelledby="proposals-list-title">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="proposals-list-title" className="text-xl font-semibold text-ink">{t('Đề xuất cải tiến')}</h2>
        <label className="field min-w-48">
          <span className="sr-only">{t('Lọc đề xuất theo trạng thái')}</span>
          <select name="proposal_filter" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label={t('Lọc đề xuất theo trạng thái')} className={SELECT}>
            <option value="">{t('Tất cả trạng thái')}</option>
            {PROPOSAL_STATES.map((state) => <option key={state} value={state}>{PROPOSAL_STATE_LABELS[state]}</option>)}
          </select>
        </label>
      </CardHeader>

      <CardContent className="mt-5 space-y-5">
        {capabilities.canMutateProposals && (
          <Disclosure label={t('Tạo đề xuất nháp')} open={createOpen} onOpenChange={setCreateOpen}>
            <CreateForm key={initialSnapshot?.id ?? 'blank'} cohorts={cohorts} snapshots={snapshots} owners={owners} busy={busy} needsCohort={needsCohort} initialSnapshot={initialSnapshot} onCreate={onCreate} onCancel={() => setCreateOpen(false)} />
          </Disclosure>
        )}

        {proposals.length === 0 ? (
          <p role="status" data-empty className="rounded-lg border border-hairline p-4 text-sm text-muted">
            {capabilities.canMutateProposals || filter ? t('Không có đề xuất cải tiến nào phù hợp bộ lọc hiện tại.') : t('Bạn chưa được giao phụ trách đề xuất nào.')}
          </p>
        ) : (
          <div className="space-y-4">
            {proposals.map((proposal) => (
              <ProposalCard key={proposal.id} proposal={proposal} owners={owners} busy={busy} onAction={onAction} onReview={onReview} boardPath={capabilities.canMutateYswd ? boardPath : null} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
