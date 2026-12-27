import { useCallback, useMemo, useState } from 'react';

export const LIST_PAGE_SIZE = 20;

/** Search, sort and page state for one server-side list. `params` goes straight into the request. */
export function useListQuery(defaultSortBy, defaultOrder = 'asc', initialTerm = '') {
  const [state, setState] = useState({ q: initialTerm, sortBy: defaultSortBy, sortOrder: defaultOrder, offset: 0, filters: {} });
  // Any change to what is listed starts again from the first page.
  const change = useCallback((patch) => setState((current) => ({ ...current, offset: 0, ...patch })), []);
  const filter = useCallback((key, value) => setState((current) => ({ ...current, offset: 0, filters: { ...current.filters, [key]: value } })), []);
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
