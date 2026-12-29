import { useCallback, useMemo, useState } from 'react';

export const LIST_PAGE_SIZE = 20;

/** Search, sort and page state for one server-side list. `params` goes straight into the request. */
export function useListQuery(defaultSortBy, defaultOrder = 'asc', initialTerm = '') {
  const [state, setState] = useState({ q: initialTerm, sortBy: defaultSortBy, sortOrder: defaultOrder, offset: 0, filters: {} });
  // Any change to what is listed starts again from the first page.
  // Setting what is already set keeps the same state, so nothing is fetched or redrawn again.
  const change = useCallback((patch) => setState((current) => {
    const next = { ...current, offset: 0, ...patch };
    return Object.keys(next).every((key) => next[key] === current[key]) ? current : next;
  }), []);
  const filter = useCallback((key, value) => setState((current) => ((current.filters[key] ?? '') === (value ?? '') && current.offset === 0
    ? current
    : { ...current, offset: 0, filters: { ...current.filters, [key]: value } })), []);
  const params = useMemo(() => ({
    ...(state.q ? { q: state.q } : {}),
    sortBy: state.sortBy,
    sortOrder: state.sortOrder,
    limit: LIST_PAGE_SIZE,
    offset: state.offset,
    ...Object.fromEntries(Object.entries(state.filters).filter(([, value]) => value)),
  }), [state]);
  return { ...state, params, change, filter };
}
