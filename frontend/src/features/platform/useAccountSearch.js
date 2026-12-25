import { useEffect, useState } from 'react';
import { listPlatformUsers } from '../../api/platform-admin.js';

/**
 * Accounts that can be made Org Admin, found by email or name. Nothing is requested until a term is entered.
 * The shape is what RecipientPicker reads.
 */
export function useAccountSearch() {
  const [query, setQuery] = useState({ term: '', run: 0 });
  const [state, setState] = useState({ items: [], loading: false, failed: false });

  useEffect(() => {
    if (!query.term) { setState({ items: [], loading: false, failed: false }); return undefined; }
    const controller = new AbortController();
    setState({ items: [], loading: true, failed: false });
    listPlatformUsers({ search: query.term, status: 'active', emailVerified: true, limit: 20, offset: 0 }, { signal: controller.signal })
      .then(({ items }) => setState({
        items: items.map((user) => ({ userId: user.userPublicId, displayName: `${user.displayName} — ${user.email}` })),
        loading: false,
        failed: false,
      }))
      .catch(() => { if (!controller.signal.aborted) setState({ items: [], loading: false, failed: true }); });
    return () => controller.abort();
  }, [query]);

  return {
    ...state,
    term: query.term,
    // Searching the same text again asks the server again, so a failed lookup can be retried.
    search: (term) => setQuery((current) => ({ term, run: current.run + 1 })),
    nameOf: () => undefined,
  };
}
