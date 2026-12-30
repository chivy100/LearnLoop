import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider.jsx';
import { onboardingApi } from '../../api/onboarding.js';
import Button from '../ui/button.jsx';
import WelcomeModal from './WelcomeModal.jsx';
import TourOverlay from './TourOverlay.jsx';
import CompletionModal from './CompletionModal.jsx';
import OnboardingChecklist from './OnboardingChecklist.jsx';
import ContextualHintBanner from './ContextualHintBanner.jsx';
import {
  findPageHeading,
  findResumeIndex,
  findTourAnchor,
  isNoGuideForThisPage,
  resolveOnboardingRoute,
  waitForTourAnchor,
} from './tour-steps.js';
import { t } from '../../i18n/locale.js';

// Putting the tour off lasts for the browser session, also after a reload or a change of workspace.
const PAUSED_PREFIX = 'learnloop.onboarding.paused:';
function readPaused(scopeKey) {
  try { return window.sessionStorage.getItem(PAUSED_PREFIX + scopeKey) === '1'; } catch { return false; }
}
function rememberPaused(scopeKey) {
  try { window.sessionStorage.setItem(PAUSED_PREFIX + scopeKey, '1'); } catch { /* only this page remembers it */ }
}

export default function OnboardingExperience() {
  const { status: authStatus, user, platformRoles = [], activeOrganizationPublicId } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tour, setTour] = useState(null);
  const [tourIndex, setTourIndex] = useState(0);
  const [replayMode, setReplayMode] = useState(false);
  const [pausedInSession, setPausedInSession] = useState(false);
  const [showCompletion, setShowCompletion] = useState(false);
  const [anchorFound, setAnchorFound] = useState(true);
  const [layoutTick, setLayoutTick] = useState(0);
  const [busyKey, setBusyKey] = useState(null);
  const [tourNotice, setTourNotice] = useState('');
  const [inlineSlot, setInlineSlot] = useState(null);
  const [hintSlot, setHintSlot] = useState(null);

  const restoreFocusRef = useRef(null);
  const requestSequenceRef = useRef(0);
  const loadedScopeRef = useRef(null);
  const recordedRef = useRef(new Set());

  const isAuthReady = authStatus === 'authenticated' && Boolean(user);

  // Locate the layout shell's inline slot so checklist/hint stay inside main content
  // while modals & TourOverlay remain mounted across AppShell <-> PublicShell transitions.
  useEffect(() => {
    if (!isAuthReady || typeof document === 'undefined') {
      setInlineSlot(null);
      setHintSlot(null);
      return;
    }
    const findSlots = () => {
      setInlineSlot(document.getElementById('ll-onboarding-inline-slot'));
      setHintSlot(document.getElementById('ll-onboarding-hint-slot'));
    };
    findSlots();
    const raf = requestAnimationFrame(findSlots);
    return () => cancelAnimationFrame(raf);
  }, [isAuthReady, location.pathname]);
  const userKey = user?.publicId || user?.id || user?.email || 'anon';
  const organizationPublicId = activeOrganizationPublicId || null;
  const groupModMatch = location.pathname.match(/^\/community\/groups\/([^/]+)\/moderation$/u);
  const groupPublicId = groupModMatch ? decodeURIComponent(groupModMatch[1]) : null;
  const hasPlatformRole = (platformRoles || []).some((role) => ['platform_admin', 'platform_moderator'].includes(String(role).toLowerCase()));
  const onPlatformRoute = location.pathname.startsWith('/platform-admin');
  const contextType = groupPublicId
    ? 'group'
    : (onPlatformRoute || (!organizationPublicId && hasPlatformRole)
        ? 'platform'
        : (organizationPublicId ? 'organization' : 'personal'));
  const pageScope = useMemo(() => ({
    contextType,
    organizationPublicId: contextType === 'organization' ? organizationPublicId : null,
    groupPublicId: contextType === 'group' ? groupPublicId : null,
  }), [contextType, organizationPublicId, groupPublicId]);
  // A tour visits pages of other areas. It keeps the scope it started in until it ends or the person
  // switches workspace, so opening one of its pages never ends it.
  const [tourScope, setTourScope] = useState(null);
  const scopeObject = tourScope?.workspace === organizationPublicId && tourScope.user === userKey ? tourScope.scope : pageScope;
  const scopeKey = `${userKey}:${scopeObject.contextType}:${scopeObject.organizationPublicId || scopeObject.groupPublicId || 'self'}`;

  const visibleData = data && loadedScopeRef.current === scopeKey ? data : null;

  const load = useCallback(async () => {
    if (!isAuthReady) {
      setData(null);
      setTour(null);
      setShowCompletion(false);
      setLoading(false);
      return null;
    }
    const sequence = ++requestSequenceRef.current;
    if (loadedScopeRef.current !== scopeKey) {
      loadedScopeRef.current = scopeKey;
      setData(null);
      setTour(null);
      setTourScope(null);
      setReplayMode(false);
      setPausedInSession(readPaused(scopeKey));
      setShowCompletion(false);
      setTourNotice('');
    }
    setLoading(true);
    setError(false);
    try {
      const response = await onboardingApi.active(scopeObject);
      if (sequence === requestSequenceRef.current) {
        setData(response);
        return response;
      }
      return null;
    } catch (failure) {
      if (sequence === requestSequenceRef.current && !isNoGuideForThisPage(failure)) setError(true);
      return null;
    } finally {
      if (sequence === requestSequenceRef.current) setLoading(false);
    }
  }, [isAuthReady, scopeKey, scopeObject]);

  useEffect(() => {
    void load();
  }, [load]);

  const checklist = useMemo(
    () => (visibleData?.filteredSteps || []).filter((step) => step.kind === 'checklist'),
    [visibleData],
  );
  const allTourSteps = useMemo(
    () => (visibleData?.filteredSteps || []).filter((step) => step.kind === 'tour'),
    [visibleData],
  );
  const welcomeItem = useMemo(
    () => (visibleData?.filteredSteps || []).find((step) => step.kind === 'welcome') || null,
    [visibleData],
  );
  const hint = useMemo(
    () => (visibleData?.filteredSteps || []).find((step) => step.kind === 'hint' && !step.dismissed && step.anchor && findTourAnchor(step.anchor)),
    [visibleData],
  );

  // The router hands out a new function on every page, so it is read from here and never restarts a step.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const shownStepRef = useRef(null);

  // Navigate to the active step's route (if defined) and highlight its anchor once rendered.
  useEffect(() => {
    const step = tour?.[tourIndex];
    if (!step) {
      shownStepRef.current = null;
      setAnchorFound(true);
      return undefined;
    }
    let cancelled = false;
    let activeTarget = null;
    let priorDescription = null;

    const targetRoute = resolveOnboardingRoute(step.routePath, scopeObject.organizationPublicId, scopeObject.groupPublicId);
    // Only a new step moves the person. Afterwards they may open any page while the tour card stays.
    if (targetRoute && shownStepRef.current !== step && window.location.pathname !== targetRoute) {
      navigateRef.current(targetRoute);
    }
    shownStepRef.current = step;

    if (step.anchor) {
      // A folded menu section opens so that the step can point at its entry.
      document.querySelectorAll(`[data-tour-anchor="${step.anchor}"]`).forEach((element) => element.closest('.sidebar-group.is-closed')?.querySelector('button.sidebar-group-title')?.click());
      void waitForTourAnchor(step.anchor, { timeoutMs: 1200, intervalMs: 80 }).then((found) => {
        if (cancelled) return;
        // The menu entry is absent on small screens and on public pages: point at the page's own heading instead.
        const onStepPage = !targetRoute || window.location.pathname === targetRoute;
        const el = found ?? (onStepPage ? findPageHeading() : null);
        if (!el) {
          setAnchorFound(false);
          return;
        }
        setAnchorFound(true);
        activeTarget = el;
        priorDescription = el.getAttribute('aria-describedby');
        el.setAttribute('data-tour-active', 'true');
        el.setAttribute('aria-describedby', [priorDescription, 'product-tour-description'].filter(Boolean).join(' '));
        // On small screens the card sits over the lower part of the page, so the target goes to the top.
        el.scrollIntoView?.({ block: window.innerWidth < 1024 ? 'start' : 'nearest', inline: 'nearest' });
      });
    } else {
      setAnchorFound(true);
    }

    return () => {
      cancelled = true;
      if (activeTarget) {
        activeTarget.removeAttribute('data-tour-active');
        if (priorDescription) activeTarget.setAttribute('aria-describedby', priorDescription);
        else activeTarget.removeAttribute('aria-describedby');
      }
    };
  }, [tour, tourIndex, scopeObject, layoutTick]);

  // Resizing can swap the menu for a drawer, so the target is looked up again.
  useEffect(() => {
    if (!tour) return undefined;
    let timer;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setLayoutTick((tick) => tick + 1), 200);
    };
    window.addEventListener('resize', onResize);
    return () => { clearTimeout(timer); window.removeEventListener('resize', onResize); };
  }, [tour]);

  const putOff = useCallback(() => {
    rememberPaused(scopeKey);
    setPausedInSession(true);
  }, [scopeKey]);

  /** Opened from the help page: a finished tour is shown again, an unfinished one goes on and is recorded. */
  const startTour = useCallback(async ({ fromHelp = false } = {}) => {
    if (busyKey || !isAuthReady) return;
    setBusyKey('tour-start');
    setShowCompletion(false);
    putOff();
    restoreFocusRef.current = document.activeElement;

    let currentData = visibleData;
    if (!currentData) {
      currentData = await load();
      if (!currentData) {
        setBusyKey(null);
        return;
      }
    }

    const candidates = (currentData.filteredSteps || []).filter((step) => step.kind === 'tour');
    if (candidates.length === 0) {
      setTour(null);
      setTourNotice(t('Hiện chưa có bước hướng dẫn khả dụng cho vai trò này.'));
      setBusyKey(null);
      return;
    }

    try {
      setTourScope({ scope: scopeObject, workspace: organizationPublicId, user: userKey });
      if (fromHelp && !['PENDING', 'IN_PROGRESS'].includes(currentData.onboardingStatus)) {
        // Strictly read-only authorization check: NEVER mutates COMPLETED progress.
        await onboardingApi.update({ programVersion: currentData.programVersion, action: 'replay' }, scopeObject);
        setReplayMode(true);
        setTour(candidates);
        setTourIndex(0);
      } else {
        await onboardingApi.update({ programVersion: currentData.programVersion, action: 'start_tour' }, scopeObject);
        setReplayMode(false);
        recordedRef.current = new Set(candidates.filter((step) => step.progressStatus).map((step) => step.key));
        setTour(candidates);
        // PENDING ALWAYS starts at step 0 (Introduction).
        // resumeStepKey is ONLY honored for a genuinely IN_PROGRESS session and validated against candidates.
        const initialIndex = currentData.onboardingStatus === 'IN_PROGRESS'
          ? findResumeIndex(candidates, currentData.resumeStepKey)
          : 0;
        setTourIndex(Math.max(0, Math.min(candidates.length - 1, initialIndex)));
      }
      setTourNotice('');
    } catch {
      setTour(null);
      setTourScope(null);
      setError(true);
    } finally {
      setBusyKey(null);
    }
  }, [busyKey, isAuthReady, visibleData, load, scopeObject, organizationPublicId, userKey, putOff]);

  useEffect(() => {
    const onReplay = () => { void startTour({ fromHelp: true }); };
    window.addEventListener('learnloop:onboarding-replay', onReplay);
    return () => window.removeEventListener('learnloop:onboarding-replay', onReplay);
  }, [startTour]);

  const restoreFocus = useCallback(() => {
    requestAnimationFrame(() => {
      if (restoreFocusRef.current?.isConnected) restoreFocusRef.current.focus?.();
      else document.querySelector('[data-tour-anchor="app.home"]')?.focus?.();
    });
  }, []);

  const endTour = useCallback(() => {
    setTour(null);
    setTourScope(null);
  }, []);

  const pauseTour = useCallback(async () => {
    if (replayMode) {
      endTour();
      setReplayMode(false);
      restoreFocus();
      return;
    }
    setBusyKey('tour-pause');
    try {
      if (visibleData?.programVersion) {
        await onboardingApi.update({ programVersion: visibleData.programVersion, action: 'pause_tour' }, scopeObject);
        await load();
      }
      putOff();
      endTour();
      restoreFocus();
    } catch {
      setError(true);
    } finally {
      setBusyKey(null);
    }
  }, [replayMode, visibleData, scopeObject, load, restoreFocus, putOff, endTour]);

  const dismissTour = useCallback(async () => {
    setBusyKey('tour-pause');
    try {
      if (visibleData?.programVersion) {
        await onboardingApi.skipTour(visibleData.programVersion, scopeObject);
        await load();
      }
      putOff();
      endTour();
      restoreFocus();
    } catch {
      setError(true);
    } finally {
      setBusyKey(null);
    }
  }, [visibleData, scopeObject, load, restoreFocus, putOff, endTour]);

  /** Steps passed over by jumping ahead are recorded as skipped, so the tour can still be finished. */
  const jumpToStep = useCallback(async (target) => {
    const index = Math.max(0, Math.min(tour.length - 1, target));
    const passed = replayMode ? [] : tour.slice(tourIndex, index).filter((step) => !recordedRef.current.has(step.key));
    if (passed.length > 0) {
      setBusyKey('tour-jump');
      try {
        for (const step of passed) {
          await onboardingApi.update({ programVersion: visibleData.programVersion, action: 'skip_step', stepKey: step.key }, scopeObject);
          recordedRef.current.add(step.key);
        }
      } catch {
        setError(true);
        return;
      } finally {
        setBusyKey(null);
      }
    }
    setTourIndex(index);
  }, [tour, tourIndex, replayMode, visibleData, scopeObject]);

  const nextTourStep = useCallback(async () => {
    const current = tour?.[tourIndex];
    if (!current) return;

    if (replayMode) {
      if (tourIndex + 1 < tour.length) setTourIndex((idx) => idx + 1);
      else {
        endTour();
        setReplayMode(false);
        restoreFocus();
      }
      return;
    }

    setBusyKey(current.key);
    try {
      const result = await onboardingApi.update(
        { programVersion: visibleData.programVersion, action: 'complete_step', stepKey: current.key },
        scopeObject,
      );
      recordedRef.current.add(current.key);
      if (tourIndex + 1 < tour.length) {
        setTourIndex((idx) => idx + 1);
      } else {
        const refreshed = await load();
        endTour();
        // ONLY show CompletionModal when backend authoritatively confirms COMPLETED.
        if (result?.onboardingStatus === 'COMPLETED' || refreshed?.onboardingStatus === 'COMPLETED') {
          setShowCompletion(true);
        } else {
          restoreFocus();
        }
      }
    } catch {
      setError(true);
    } finally {
      setBusyKey(null);
    }
  }, [tour, tourIndex, replayMode, visibleData, scopeObject, load, restoreFocus, endTour]);

  const updateChecklistStep = useCallback(async (stepKey, action) => {
    if (!visibleData?.programVersion) return;
    setBusyKey(stepKey);
    try {
      await onboardingApi.update({ programVersion: visibleData.programVersion, action, stepKey }, scopeObject);
      await load();
    } catch {
      setError(true);
    } finally {
      setBusyKey(null);
    }
  }, [visibleData, scopeObject, load]);

  useEffect(() => {
    if (!tour) return undefined;
    const onKeyDown = (event) => {
      if (busyKey) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        void pauseTour();
        return;
      }
      if (event.key === 'ArrowRight' && !event.target?.closest?.('input, textarea, select')) {
        event.preventDefault();
        void nextTourStep();
      }
      if (event.key === 'ArrowLeft' && !event.target?.closest?.('input, textarea, select')) {
        event.preventDefault();
        setTourIndex((idx) => Math.max(0, idx - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tour, busyKey, pauseTour, nextTourStep]);

  if (!isAuthReady) return null;

  // FINAL: ZERO update announcements ever.
  // Auto-open Welcome ONLY for Cohort A (PENDING) or genuinely IN_PROGRESS sessions.
  const shouldShowModal = Boolean(
    visibleData
    && welcomeItem
    && !tour
    && !showCompletion
    && !pausedInSession
    && visibleData.shouldAutoStart === true
    && (visibleData.onboardingStatus === 'PENDING' || visibleData.onboardingStatus === 'IN_PROGRESS'),
  );

  const inlineContent = (
    <>
      {(loading || !visibleData) && !error && (
        <p className="sr-only" role="status">{t('Đang tải hướng dẫn không gian làm việc…')}</p>
      )}
      {error && (
        <div className="mt-4" role="status">
          <p className="fine-print">{t('Hướng dẫn tạm thời không khả dụng. Bạn vẫn có thể tiếp tục sử dụng không gian làm việc bình thường.')}</p>
          <Button variant="quiet" onClick={load}>{t('Thử lại hướng dẫn')}</Button>
        </div>
      )}
      {tourNotice && <p className="fine-print mt-3" role="status">{tourNotice}</p>}

      {visibleData && (
        <>
          {location.pathname === '/app' && (
            <OnboardingChecklist
              items={checklist}
              loading={loading}
              error={false}
              busyKey={busyKey}
              onComplete={updateChecklistStep}
              onRetry={load}
            />
          )}
        </>
      )}
    </>
  );

  return (
    <>
      {inlineSlot ? createPortal(inlineContent, inlineSlot) : null}
      {/* Contextual hints sit above the page they describe; public pages have no slot for them. */}
      {hintSlot && visibleData ? createPortal(
          <ContextualHintBanner
            hint={hint}
            busy={busyKey === hint?.key}
            onDismiss={async () => {
              setBusyKey(hint.key);
              try {
                await onboardingApi.dismissHint(hint.contextKey, organizationPublicId);
                await load();
              } catch {
                setError(true);
              } finally {
                setBusyKey(null);
              }
            }}
          />,
        hintSlot,
      ) : null}

      {visibleData && (
        <>
          {shouldShowModal && (
            <WelcomeModal
              item={welcomeItem}
              onboardingStatus={visibleData.onboardingStatus}
              progressSummary={visibleData.progressSummary}
              busy={busyKey === 'tour-start' || busyKey === 'tour-pause'}
              onStart={() => void startTour()}
              onPause={() => void pauseTour()}
              onDismiss={() => void dismissTour()}
            />
          )}

          {tour && tour[tourIndex] && (
            <TourOverlay
              step={tour[tourIndex]}
              steps={tour}
              index={tourIndex}
              total={tour.length}
              replayMode={replayMode}
              anchorFound={anchorFound}
              busy={Boolean(busyKey)}
              onJumpToIndex={(idx) => void jumpToStep(idx)}
              onBack={() => setTourIndex((idx) => Math.max(0, idx - 1))}
              onNext={() => void nextTourStep()}
              onPause={() => void pauseTour()}
              onClose={() => void pauseTour()}
            />
          )}

          <CompletionModal
            open={showCompletion}
            tourSteps={allTourSteps}
            organizationPublicId={organizationPublicId}
            onClose={() => {
              setShowCompletion(false);
              restoreFocus();
            }}
          />
        </>
      )}
    </>
  );
}
