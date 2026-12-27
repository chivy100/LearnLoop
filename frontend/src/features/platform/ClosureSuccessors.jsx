import { useEffect, useState } from 'react';
import { listClosureSuccessors } from '../../api/platform-admin.js';
import CanonicalErrorAlert from '../../components/CanonicalErrorAlert.jsx';
import Button from '../../components/ui/button.jsx';
import Input from '../../components/ui/input.jsx';
import { t } from '../../i18n/locale.js';

/**
 * Lists the groups that would lose their only owner and asks who takes over each of them.
 * `onChange` receives the choices, or null while the account cannot be closed yet.
 */
export default function ClosureSuccessors({ userPublicId, disabled = false, onChange }) {
  const [state, setState] = useState({ groups: null, error: null });
  const [chosen, setChosen] = useState({});
  const [draft, setDraft] = useState('');
  const [term, setTerm] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    listClosureSuccessors(userPublicId, { q: term, signal: controller.signal })
      .then((groups) => setState({ groups, error: null }))
      .catch((error) => { if (!controller.signal.aborted) setState({ groups: null, error }); });
    return () => controller.abort();
  }, [userPublicId, term, attempt]);

  const { groups, error } = state;
  useEffect(() => {
    const complete = groups?.every((group) => chosen[group.groupPublicId]);
    onChange(complete
      ? groups.map((group) => ({ groupPublicId: group.groupPublicId, successorUserPublicId: chosen[group.groupPublicId].userPublicId }))
      : null);
  }, [groups, chosen, onChange]);

  if (error) return <div className="sm:col-span-3"><CanonicalErrorAlert error={error} onRetry={() => setAttempt((value) => value + 1)} /></div>;
  if (!groups) return <p className="text-sm text-muted sm:col-span-3" role="status">{t('Đang kiểm tra các nhóm mà tài khoản này làm chủ…')}</p>;
  if (groups.length === 0) return null;

  const search = () => setTerm(draft.trim());
  return (
    <fieldset className="grid gap-3 rounded-lg border border-hairline bg-subtle p-4 sm:col-span-3" disabled={disabled}>
      <legend className="px-1 text-sm font-semibold text-ink">{t('Chọn chủ nhóm mới')}</legend>
      <p className="text-sm text-text-secondary">{t('Tài khoản này là chủ duy nhất của các nhóm dưới đây. Mỗi nhóm cần một thành viên tiếp quản trước khi đóng tài khoản.')}</p>
      {(term || groups.some((group) => group.hasMore)) && (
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
      {groups.map((group) => {
        const current = chosen[group.groupPublicId];
        const listed = group.candidates.some((candidate) => candidate.userPublicId === current?.userPublicId);
        const options = current && !listed ? [current, ...group.candidates] : group.candidates;
        return (
          <label key={group.groupPublicId} className="field">
            <span>{t('Chủ mới của nhóm "{name}" *', { name: group.groupName })}</span>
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
    </fieldset>
  );
}
