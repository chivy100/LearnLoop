import { useEffect, useRef, useState } from 'react';
import { listRecipients } from '../api/recipients.js';
import Button from './ui/button.jsx';
import Input from './ui/input.jsx';
import { t } from '../i18n/locale.js';
import { ORG_ROLE_LABELS_VI } from '../i18n/vi.js';

/** One lookup shared by every picker on a screen, so a list of forms does not repeat the request. */
export function useRecipients(orgId, { enabled = true, purpose, cohortId } = {}) {
  // `turn` counts the searches: asking again for the same name still asks the server, as after a failed load.
  const [{ term, turn }, setSearch] = useState({ term: '', turn: 0 });
  const [state, setState] = useState({ items: [], loading: false, failed: false });

  useEffect(() => {
    if (!orgId || !enabled) return undefined;
    const controller = new AbortController();
    setState((current) => ({ ...current, loading: true, failed: false }));
    listRecipients(orgId, term, { signal: controller.signal, purpose, cohortId })
      .then((items) => setState({ items, loading: false, failed: false }))
      .catch(() => { if (!controller.signal.aborted) setState({ items: [], loading: false, failed: true }); });
    return () => controller.abort();
  }, [orgId, term, turn, enabled, purpose, cohortId]);

  // Names seen in earlier searches, so a saved choice keeps its name after the list changes.
  const names = useRef(new Map());
  for (const item of state.items) names.current.set(item.userId, item.displayName);

  return { ...state, term, search: (next) => setSearch((last) => ({ term: next, turn: last.turn + 1 })), nameOf: (userId) => names.current.get(String(userId)) };
}

// `current` is a choice already saved on the record: it stays selectable although a search may not list it.
export default function RecipientPicker({
  id, recipients, value, valueKey, onChange, current = '', error = '', required = true,
  searchLabel = t('Tìm giảng viên hoặc mentor theo tên'), label = t('Người nhận'), placeholder = t('Chọn người nhận'),
  emptyText = t('Không tìm thấy giảng viên hoặc mentor phù hợp trong tổ chức này.'),
}) {
  const [draft, setDraft] = useState(recipients.term);
  const run = () => recipients.search(draft.trim());
  // A choice that the latest search no longer returns must not be sent unseen.
  const listed = (id_) => recipients.items.some((item) => item[valueKey] === id_);
  const selected = listed(value) || (current && value === current) ? value : '';
  const roleNames = (item) => (item.roles ?? []).map((role) => ORG_ROLE_LABELS_VI[role]).filter(Boolean).join(', ');
  const option = (item) => <option key={item[valueKey]} value={item[valueKey]}>{roleNames(item) ? `${item.displayName} (${roleNames(item)})` : item.displayName}</option>;
  const own = recipients.items.filter((item) => item.inCohort);
  const others = recipients.items.filter((item) => !item.inCohort);
  useEffect(() => {
    if (value && !selected && !recipients.loading) onChange('');
  }, [value, selected, recipients.loading]);

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="field grow" htmlFor={`${id}-search`}>
          <span>{searchLabel}</span>
          <Input
            id={`${id}-search`}
            type="search"
            maxLength={100}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); run(); } }}
          />
        </label>
        <Button type="button" variant="secondary" onClick={run}>{t('Tìm')}</Button>
      </div>
      <label className="field" htmlFor={id}>
        <span>{label}</span>
        <select id={id} name="recipient" required={required} value={selected} onChange={(event) => onChange(event.target.value)}>
          <option value="">{recipients.loading ? t('Đang tải…') : placeholder}</option>
          {current && !listed(current) && <option value={current}>{recipients.nameOf(current) ?? t('Người phụ trách hiện tại (mã {id})', { id: current })}</option>}
          {own.length === 0 ? others.map(option) : (
            <>
              <optgroup label={t('Giảng viên, cố vấn của khóa này')}>{own.map(option)}</optgroup>
              {others.length > 0 && <optgroup label={t('Người khác trong tổ chức')}>{others.map(option)}</optgroup>}
            </>
          )}
        </select>
        {error && <small className="text-red-800">{error}</small>}
      </label>
      {!recipients.loading && !recipients.failed && recipients.term && recipients.items.length > 0 && (
        <p className="text-sm text-muted" role="status">{t('Tìm thấy {count} kết quả. Hãy chọn trong ô “{label}”.', { count: recipients.items.length, label })}</p>
      )}
      {!recipients.loading && recipients.failed && <p className="text-sm text-muted" role="alert">{t('Không tải được danh sách người nhận. Hãy thử tìm lại.')}</p>}
      {!recipients.loading && !recipients.failed && recipients.items.length === 0 && (
        <p className="text-sm text-muted" role="status">{emptyText}</p>
      )}
    </div>
  );
}
