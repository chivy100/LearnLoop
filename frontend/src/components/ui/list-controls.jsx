import { useEffect, useState } from 'react';
import Button from './button.jsx';
import Input from './input.jsx';
import { t } from '../../i18n/locale.js';

/** Search box, sort picker and pager for a list that the Backend searches, sorts and pages. */
export default function ListControls({ list, label, sorts, pagination, hideSearch = false, filters = [] }) {
  const [term, setTerm] = useState(list.q);
  useEffect(() => { setTerm(list.q); }, [list.q]);
  const total = pagination?.total;
  const limit = pagination?.limit ?? 20;
  const from = total ? list.offset + 1 : 0;
  const to = Math.min(list.offset + limit, total ?? 0);
  return (
    <div className="my-4 grid gap-3">
      <form
        className="flex flex-wrap items-end gap-2"
        role="search"
        aria-label={label}
        onSubmit={(event) => { event.preventDefault(); list.change({ q: term.trim() }); }}
      >
        {!hideSearch && (
          <label className="grid min-w-48 flex-1 gap-1 text-sm font-semibold">
            {label}
            <Input type="search" maxLength={100} value={term} onChange={(event) => setTerm(event.target.value)} />
          </label>
        )}
        <label className="grid gap-1 text-sm font-semibold">
          {t('Sắp xếp theo')}
          <select className="min-h-11 rounded-xl border border-border bg-white px-3 text-ink" value={list.sortBy} onChange={(event) => list.change({ sortBy: event.target.value })}>
            {sorts.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        </label>
        {filters.map(([key, text, options]) => (
          <label key={key} className="grid gap-1 text-sm font-semibold">
            {text}
            <select className="min-h-11 rounded-xl border border-border bg-white px-3 text-ink" value={list.filters[key] ?? ''} onChange={(event) => list.filter(key, event.target.value)}>
              <option value="">{t('Tất cả')}</option>
              {Object.entries(options).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </label>
        ))}
        <Button variant="secondary" onClick={() => list.change({ sortOrder: list.sortOrder === 'asc' ? 'desc' : 'asc' })}>
          {list.sortOrder === 'asc' ? t('Tăng dần') : t('Giảm dần')}
        </Button>
        {!hideSearch && <Button type="submit">{t('Tìm')}</Button>}
      </form>
      {Number.isInteger(total) && (total > limit || list.offset > 0 || list.q || Object.values(list.filters).some(Boolean)) && (
        <nav className="flex flex-wrap items-center gap-2" aria-label={t('Phân trang')}>
          <span className="text-sm text-muted tabular-nums" role="status">{t('{from}–{to} trên {total}', { from, to, total })}</span>
          <Button variant="secondary" disabled={list.offset === 0} onClick={() => list.change({ offset: Math.max(0, list.offset - limit) })}>{t('Trang trước')}</Button>
          <Button variant="secondary" disabled={list.offset + limit >= total} onClick={() => list.change({ offset: list.offset + limit })}>{t('Trang sau')}</Button>
        </nav>
      )}
    </div>
  );
}
