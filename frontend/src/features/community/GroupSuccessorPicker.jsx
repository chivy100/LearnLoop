import { useEffect, useState } from 'react';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import StatusNotice from '../../components/ui/status-notice.jsx';
import { t } from '../../i18n/locale.js';

/**
 * Lists the study groups that would lose their only owner and asks who takes over each of them.
 * `load({ q, signal })` returns the groups with the members who may take over; keep it stable between renders.
 * `onChange` receives the choices, or null while something still has to be chosen.
 */
export default function GroupSuccessorPicker({ load, disabled = false, description, onChange }) {
  const [state, setState] = useState({ groups: null, error: null });
  const [chosen, setChosen] = useState({});
  const [draft, setDraft] = useState('');
  const [term, setTerm] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    load({ q: term, signal: controller.signal })
      .then((groups) => setState({ groups, error: null }))
      .catch((error) => { if (!controller.signal.aborted) setState({ groups: null, error }); });
    return () => controller.abort();
  }, [load, term, attempt]);

  const { groups, error } = state;
  const toChoose = groups?.filter((group) => !group.willArchive);
  const toArchive = groups?.filter((group) => group.willArchive) ?? [];
  useEffect(() => {
    const waiting = groups?.filter((group) => !group.willArchive);
    const complete = waiting?.every((group) => chosen[group.groupPublicId]);
    onChange(complete
      ? waiting.map((group) => ({ groupPublicId: group.groupPublicId, successorUserPublicId: chosen[group.groupPublicId].userPublicId }))
      : null);
  }, [groups, chosen, onChange]);

  if (error) return <div className="sm:col-span-full"><CanonicalErrorAlert error={error} onRetry={() => setAttempt((value) => value + 1)} /></div>;
  if (!groups) return <p className="text-sm text-muted sm:col-span-full" role="status" data-loading>{t('Đang kiểm tra các nhóm học tập mà người này làm chủ…')}</p>;
  if (groups.length === 0) return null;

  const search = () => { setTerm(draft.trim()); setAttempt((value) => value + 1); };
  return (
    <>
    {toArchive.length > 0 && (
      <StatusNotice variant="warning" className="sm:col-span-full">
        {t('Nhóm không còn ai đủ điều kiện làm chủ nên sẽ được lưu trữ: {names}.', { names: toArchive.map((group) => group.groupName).join(', ') })}
      </StatusNotice>
    )}
    {toChoose.length > 0 && <fieldset className="grid gap-3 rounded-lg border border-hairline bg-subtle p-4 sm:col-span-full" disabled={disabled}>
      <legend className="px-1 text-sm font-semibold text-ink">{t('Chọn chủ nhóm mới')}</legend>
      <p className="text-sm text-text-secondary">{description}</p>
      {(term || toChoose.some((group) => group.hasMore)) && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="field grow">
            <span>{t('Tìm thành viên theo tên')}</span>
            <Input
              name="successor_search"
              type="search"
              maxLength={100}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); search(); } }}
            />
          </label>
          <Button type="button" variant="secondary" onClick={search}>{t('Tìm')}</Button>
        </div>
      )}
      {toChoose.map((group) => {
        const current = chosen[group.groupPublicId];
        const listed = group.candidates.some((candidate) => candidate.userPublicId === current?.userPublicId);
        const options = current && !listed ? [current, ...group.candidates] : group.candidates;
        return (
          <label key={group.groupPublicId} className="field">
            <span>{t('Chủ mới của nhóm "{name}"', { name: group.groupName })}</span>
            <select
              name={`successor_${group.groupPublicId}`}
              required
              value={current?.userPublicId ?? ''}
              onChange={(event) => setChosen((previous) => ({
                ...previous,
                [group.groupPublicId]: options.find((candidate) => candidate.userPublicId === event.target.value),
              }))}
            >
              <option value="">{t('Chọn thành viên')}</option>
              {options.map((candidate) => <option key={candidate.userPublicId} value={candidate.userPublicId}>{candidate.displayName}</option>)}
            </select>
            {group.hasMore && <small className="text-muted">{t('Danh sách chỉ hiện 50 người đầu. Hãy tìm theo tên nếu chưa thấy.')}</small>}
          </label>
        );
      })}
    </fieldset>}
    </>
  );
}
