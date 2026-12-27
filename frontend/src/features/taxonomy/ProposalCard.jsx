import { useState } from 'react';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import { formatDay, t } from '../../i18n/locale.js';
import { PROPOSAL_ORIGIN_LABELS } from '../../components/ui/code-labels.js';
import { CHANGE_LABELS, DECISION_LABELS, OPEN_TRACKS, TRACK_LABELS, describeChange } from './proposal-model.js';

const PILL = Object.freeze({ pending_human_review: 'status-validated', approved: 'status-committed', rejected: 'status-invalid', withdrawn: 'status-cancelled' });

/** One proposed change: who sent it, what it would do and, while it waits, what the reader may do with it. */
export default function ProposalCard({ item, busy, onReview, onWithdraw }) {
  const [track, setTrack] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const waiting = item.status === 'pending_human_review';
  const needsTrack = item.proposalKind === 'new_role' && !item.change?.domainTrack;

  return (
    <li className="rounded-xl border border-hairline p-4 grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-ink [overflow-wrap:anywhere]">{item.proposedTerm}</strong>
        <span className={`status-pill ${PILL[item.status] ?? ''}`}>{DECISION_LABELS[item.status] ?? item.status}</span>
      </div>
      <p className="text-sm">{CHANGE_LABELS[item.proposalKind] ?? item.proposalKind} · {describeChange(item)}</p>
      <p className="text-xs text-muted">
        {item.isOwn ? t('Bạn đề xuất ngày {date}', { date: formatDay(item.createdAt) }) : t('{name} đề xuất ngày {date}', { name: item.proposedByName ?? t('Không rõ người đề xuất'), date: formatDay(item.createdAt) })}
        {item.originType !== 'manual' && ` · ${PROPOSAL_ORIGIN_LABELS[item.originType] ?? item.originType}`}
      </p>
      {!waiting && item.reviewedByName && <p className="text-xs text-muted">{t('{name} quyết định ngày {date}', { name: item.reviewedByName, date: formatDay(item.reviewedAt) })}</p>}
      {item.reviewNote && <p className="text-sm [overflow-wrap:anywhere]">{t('Lý do: {reason}', { reason: item.reviewNote })}</p>}
      {waiting && item.isOwn && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => onWithdraw(item)}>{t('Rút lại')}</Button>
          <span className="text-sm text-muted">{t('Cần một Quản trị viên nền tảng khác duyệt.')}</span>
        </div>
      )}
      {waiting && !item.isOwn && (
        <>
          {needsTrack && (
            <label className="field max-w-xs">
              <span>{t('Nhóm ngành IT')}</span>
              <select name={`proposalTrack_${item.id}`} value={track} onChange={(event) => setTrack(event.target.value)}>
                <option value="">{t('Chọn nhóm trước khi duyệt')}</option>
                {OPEN_TRACKS.map((value) => <option key={value} value={value}>{TRACK_LABELS[value]}</option>)}
              </select>
            </label>
          )}
          {rejecting ? (
            <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (reason.trim()) onReview(item, { decision: 'reject', reviewNote: reason.trim() }); }}>
              <label className="field"><span>{t('Lý do từ chối (người đề xuất đọc được)')}</span><Input required name={`rejectReason_${item.id}`} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
              <div className="button-row">
                <Button type="submit" variant="danger" disabled={busy || !reason.trim()}>{t('Từ chối đề xuất')}</Button>
                <Button type="button" variant="quiet" onClick={() => setRejecting(false)}>{t('Hủy')}</Button>
              </div>
            </form>
          ) : (
            <div className="button-row">
              <Button type="button" disabled={busy || (needsTrack && !track)} onClick={() => onReview(item, { decision: 'approve', ...(needsTrack ? { domainTrack: track } : {}) })}>{t('Phê duyệt')}</Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setRejecting(true)}>{t('Từ chối')}</Button>
            </div>
          )}
        </>
      )}
    </li>
  );
}
