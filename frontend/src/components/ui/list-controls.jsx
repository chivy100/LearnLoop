import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Search } from 'lucide-react';
import Button from './button.jsx';
import Input from './input.jsx';
import { t } from '../../i18n/locale.js';

/** A list this short is read at a glance, so it gets no toolbar. */
const SHORT_LIST = 5;
/** Lists that were long earlier in this visit show their toolbar at once. */
const seenLong = new Set();

/** Search box, sort picker and pager for a list that the Backend searches, sorts and pages. */
export default function ListControls(props) {
  const { list, label, sorts, pagination, hideSearch = false, filters = [] } = props;
  // A caller that pages its list passes `pagination`; until it is known, the length of the list is not.
  const unknown = 'pagination' in props && pagination == null;
  const [term, setTerm] = useState(list.q);
  useEffect(() => { setTerm(list.q); }, [list.q]);
  // The pager belongs under the list, wherever the toolbar sits above it.
  const bar = useRef(null);
  const [foot, setFoot] = useState(null);
  useEffect(() => {
    const node = document.createElement('div');
    setFoot(node);
    return () => node.remove();
  }, []);
  useEffect(() => {
    const parent = bar.current?.closest('[data-list-root]') ?? bar.current?.parentElement;
    if (foot && parent && parent.lastElementChild !== foot) parent.appendChild(foot);
  });
  const total = pagination?.total;
  const limit = pagination?.limit ?? 20;
  const from = total ? list.offset + 1 : 0;
  const to = Math.min(list.offset + limit, total ?? 0);
  const narrowed = Boolean(list.q) || Object.values(list.filters).some(Boolean) || list.offset > 0;
  // Judged on the whole list, so choosing a filter never makes the toolbar appear or vanish.
  const whole = useRef(null);
  if (!narrowed && Number.isInteger(total)) whole.current = Math.max(whole.current ?? 0, total);
  if (Number.isInteger(total) && (whole.current ?? Infinity) <= SHORT_LIST) return null;
  // Most lists are short, so the toolbar waits for the answer instead of showing and then vanishing.
  if (unknown && !narrowed && !seenLong.has(label)) return null;
  if ((whole.current ?? 0) > SHORT_LIST) seenLong.add(label);
  return (
    <div className="ll-list-bar ll-open my-4 grid gap-3" ref={bar}>
      <form
        className="flex flex-wrap items-end gap-2"
        role="search"
        aria-label={label}
        onSubmit={(event) => {
          event.preventDefault();
          // Nothing typed and nothing to clear: show where to type, so the press is not met with silence.
          if (!term.trim() && !list.q) event.currentTarget.querySelector('input[type="search"]')?.focus();
          else list.change({ q: term.trim() });
        }}
      >
        {!hideSearch && (
          <label className="grid min-w-48 flex-1 gap-1 text-sm font-semibold">
            <span className="sr-only">{label}</span>
            <span className="ll-search">
              <Input type="search" maxLength={100} placeholder={label} value={term} onChange={(event) => setTerm(event.target.value)} />
              <button type="submit" className="ll-icon-button" aria-label={t('Tìm')} title={t('Tìm')}><Search size={18} aria-hidden="true" /></button>
            </span>
          </label>
        )}
        {filters.map(([key, text, options]) => (Object.keys(options).length <= 3 ? (
          <div key={key} className="ll-choices" role="group" aria-label={text}>
            {[['', t('Tất cả')], ...Object.entries(options)].map(([value, name]) => (
              <button key={value} type="button" aria-pressed={(list.filters[key] ?? '') === value} onClick={() => list.filter(key, value)}>{name}</button>
            ))}
          </div>
        ) : (
          <label key={key} className="ll-inline-select">
            <span>{text}</span>
            <select value={list.filters[key] ?? ''} onChange={(event) => list.filter(key, event.target.value)}>
              <option value="">{t('Tất cả')}</option>
              {Object.entries(options).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </label>
        )))}
        <span className="ll-sort">
          {sorts.length > 1 && (
            <label className="ll-inline-select">
              <span>{t('Sắp xếp theo')}</span>
              <select value={list.sortBy} onChange={(event) => list.change({ sortBy: event.target.value })}>
                {sorts.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select>
            </label>
          )}
          <button
            type="button"
            className="ll-icon-button"
            aria-label={list.sortOrder === 'asc' ? t('Tăng dần') : t('Giảm dần')}
            title={list.sortOrder === 'asc' ? t('Tăng dần') : t('Giảm dần')}
            onClick={() => list.change({ sortOrder: list.sortOrder === 'asc' ? 'desc' : 'asc' })}
          >
            {list.sortOrder === 'asc' ? <ArrowUpNarrowWide size={18} aria-hidden="true" /> : <ArrowDownWideNarrow size={18} aria-hidden="true" />}
          </button>
        </span>
      </form>
      {foot && Number.isInteger(total) && (total > limit || list.offset > 0) && createPortal(
        <nav className="ll-pager my-4 flex flex-wrap items-center justify-center gap-2" aria-label={t('Phân trang')}>
          <span className="text-sm text-muted tabular-nums" role="status">{t('{from}–{to} trên {total}', { from, to, total })}</span>
          <Button variant="secondary" disabled={list.offset === 0} onClick={() => list.change({ offset: Math.max(0, list.offset - limit) })}>{t('Trang trước')}</Button>
          <Button variant="secondary" disabled={list.offset + limit >= total} onClick={() => list.change({ offset: list.offset + limit })}>{t('Trang sau')}</Button>
        </nav>,
        foot,
      )}
    </div>
  );
}
