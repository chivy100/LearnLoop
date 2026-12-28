import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { getNotificationSummary } from '../../api/notifications.js';
import { useAuth } from '../../auth/AuthProvider.jsx';

const EMPTY = Object.freeze({ unread: 0, latestUnreadId: null, feedbackUpdates: 0, casesWaiting: Object.freeze([]), sentFeedback: false, proposalOrganizations: Object.freeze([]) });
const POLL_MS = 60_000;
const MIN_GAP_MS = 10_000;

const NotificationsContext = createContext({ summary: EMPTY, setSummary() {}, refresh() {} });
export const useNotifications = () => useContext(NotificationsContext);

/** Newer than anything seen so far in this tab; ids are whole numbers kept as text. */
export const isNewer = (id, seen) => id !== null && (seen === null || BigInt(id) > BigInt(seen));

/**
 * Keeps the counts current: on opening a page, on coming back to the tab, and once a minute while it is
 * visible. A failed check stays silent; the next one tries again.
 */
export default function NotificationsProvider({ children }) {
  const { user, syncContexts } = useAuth();
  const { pathname } = useLocation();
  const [summary, setSummary] = useState(EMPTY);
  const lastCheck = useRef(0);
  const newest = useRef(undefined);

  const accept = useCallback((next) => {
    // A new notice may be about this person's roles, so the menus must follow it.
    if (newest.current !== undefined && isNewer(next.latestUnreadId, newest.current)) void syncContexts();
    if (newest.current === undefined || isNewer(next.latestUnreadId, newest.current)) newest.current = next.latestUnreadId;
    setSummary(next);
  }, [syncContexts]);

  const refresh = useCallback(async ({ force = false } = {}) => {
    if (document.visibilityState === 'hidden') return;
    if (!force && Date.now() - lastCheck.current < MIN_GAP_MS) return;
    lastCheck.current = Date.now();
    try { accept(await getNotificationSummary()); } catch { /* the next check tries again */ }
  }, [accept]);

  useEffect(() => {
    newest.current = undefined;
    lastCheck.current = 0;
    setSummary(EMPTY);
  }, [user?.publicId]);
  useEffect(() => { void refresh(); }, [refresh, pathname, user?.publicId]);
  useEffect(() => {
    const check = () => void refresh();
    const timer = setInterval(check, POLL_MS);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [refresh]);

  const value = useMemo(() => ({ summary, setSummary: accept, refresh }), [summary, accept, refresh]);
  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}
