import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { forgetPages } from '../pages/page-memory.js';
import { authApi } from '../api/auth.js';
import { getMyContexts } from '../api/contexts.js';
import { invalidateOrganizationRequests } from '../api/context-scope.js';
import { setApiLifecycleHandlers } from '../api/client.js';
import {
  advanceAccessTokenSessionGeneration,
  getAccessToken,
  setAccessToken,
} from '../api/session-token.js';
import { formatWorkspaceName } from '../components/ui/display-hygiene.js';
import { t } from '../i18n/locale.js';

const AuthContext = createContext(null);
const RECOVERY_RETRY_MIN_MS = 5_000;
const RECOVERY_RETRY_MAX_MS = 60_000;

function apiErrorCode(error) {
  return error?.response?.data?.error?.code;
}

function anonymousSession(message = null) {
  return {
    status: 'anonymous',
    user: null,
    platformRoles: [],
    orgContexts: [],
    activeOrganizationPublicId: null,
    message,
  };
}

function isTerminalSessionError(error) {
  return error?.response?.status === 401 || (
    error?.response?.status === 403 &&
    ['ACCOUNT_SUSPENDED', 'ACCOUNT_PENDING_VERIFICATION', 'SESSION_REVOKED'].includes(apiErrorCode(error))
  );
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState({
    status: 'initializing',
    user: null,
    platformRoles: [],
    orgContexts: [],
    activeOrganizationPublicId: null,
    message: null,
  });
  const initializationRef = useRef(null);
  const sessionEpochRef = useRef(0);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const restoreSession = useCallback(() => {
    if (!initializationRef.current) {
      initializationRef.current = (async () => {
        try {
          const refreshed = await authApi.refresh();
          setAccessToken(refreshed.accessToken);
          const contexts = await getMyContexts();
          return {
            status: 'authenticated',
            user: contexts.user,
            platformRoles: contexts.platformRoles || [],
            orgContexts: contexts.orgContexts || [],
            activeOrganizationPublicId: null,
            message: null,
          };
        } catch (error) {
          setAccessToken(null);
          if (error?.response?.status === 403 && apiErrorCode(error) === 'ACCOUNT_SUSPENDED') {
            return {
              ...anonymousSession(t('Tài khoản này hiện không thể truy cập LearnLoop.')),
              status: 'suspended',
            };
          }
          if (isTerminalSessionError(error)) return anonymousSession();
          return {
            ...anonymousSession(),
            status: 'recovery',
            tooManyRequests: error?.response?.status === 429,
            message: t('Chưa thể kiểm tra phiên đăng nhập. Vui lòng thử lại khi kết nối máy chủ sẵn sàng.'),
          };
        } finally {
          initializationRef.current = null;
        }
      })();
    }
    return initializationRef.current;
  }, []);

  const handleSessionExpired = useCallback((error) => {
    advanceAccessTokenSessionGeneration();
    sessionEpochRef.current += 1;
    setAccessToken(null);
    invalidateOrganizationRequests();
    const isSuspended = error?.response?.status === 403 && apiErrorCode(error) === 'ACCOUNT_SUSPENDED';
    setSession(isSuspended ? {
      ...anonymousSession(t('Tài khoản này hiện không thể truy cập LearnLoop.')),
      status: 'suspended',
    } : anonymousSession(
      apiErrorCode(error) === 'ACCOUNT_PENDING_VERIFICATION'
        ? t('Vui lòng xác minh email trước khi đăng nhập.')
        : t('Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại để tiếp tục.'),
    ));
  }, []);

  const clearSuspendedState = useCallback(() => {
    advanceAccessTokenSessionGeneration();
    sessionEpochRef.current += 1;
    setAccessToken(null);
    invalidateOrganizationRequests();
    setSession(anonymousSession());
  }, []);

  const handleRecoveryNeeded = useCallback((error) => {
    advanceAccessTokenSessionGeneration();
    sessionEpochRef.current += 1;
    setAccessToken(null);
    setSession((current) => ({
      ...current,
      status: 'recovery',
      tooManyRequests: error?.response?.status === 429,
      activeOrganizationPublicId: null,
      orgContexts: [],
      message: t('Không thể làm mới phiên đăng nhập. Vui lòng kiểm tra kết nối và thử lại.'),
    }));
    invalidateOrganizationRequests();
  }, []);

  const refreshContexts = useCallback(async (message = null) => {
    if (!getAccessToken()) return;
    const requestEpoch = sessionEpochRef.current;
    try {
      const contexts = await getMyContexts();
      setSession((current) => sessionEpochRef.current === requestEpoch ? ({
          ...current,
          status: 'authenticated',
          user: contexts.user,
          platformRoles: contexts.platformRoles || [],
          orgContexts: contexts.orgContexts || [],
          activeOrganizationPublicId: null,
          message,
        }) : current);
    } catch (error) {
      if (sessionEpochRef.current !== requestEpoch) return;
      if (isTerminalSessionError(error)) handleSessionExpired(error);
      else handleRecoveryNeeded(error);
    }
  }, [handleRecoveryNeeded, handleSessionExpired]);

  const handleOrganizationContextInvalid = useCallback((code) => {
    invalidateOrganizationRequests();
    const { activeOrganizationPublicId, orgContexts } = sessionRef.current;
    const left = orgContexts.find((context) => context.organizationPublicId === activeOrganizationPublicId);
    let message = t('Quyền truy cập tổ chức của bạn đã thay đổi. Danh sách không gian đã được cập nhật.');
    if (code === 'ORG_SUSPENDED') {
      message = left
        ? t('{name} đang tạm khóa nên chưa vào được. Bạn đã trở về Không gian cá nhân.', { name: formatWorkspaceName(left.name) })
        : t('Tổ chức này đang tạm khóa nên chưa vào được. Bạn đã trở về Không gian cá nhân.');
    }
    setSession((current) => ({ ...current, activeOrganizationPublicId: null, orgContexts: [], message }));
    void refreshContexts(message);
  }, [refreshContexts]);

  useEffect(() => {
    let active = true;
    setApiLifecycleHandlers({
      onSessionExpired: handleSessionExpired,
      onSessionRecoveryNeeded: handleRecoveryNeeded,
      onOrganizationContextInvalid: handleOrganizationContextInvalid,
    });
    restoreSession().then((restored) => {
      if (active) setSession(restored);
    });
    return () => {
      active = false;
      setApiLifecycleHandlers();
    };
  }, [handleOrganizationContextInvalid, handleRecoveryNeeded, handleSessionExpired, restoreSession]);

  const login = useCallback(async (credentials) => {
    let result;
    try {
      result = await authApi.login(credentials);
    } catch (error) {
      if (error?.response?.status === 403 && apiErrorCode(error) === 'ACCOUNT_SUSPENDED') {
        handleSessionExpired(error);
      }
      throw error;
    }
    advanceAccessTokenSessionGeneration();
    sessionEpochRef.current += 1;
    setAccessToken(result.accessToken);
    const next = {
      status: 'authenticated',
      user: result.user,
      platformRoles: result.platformRoles || [],
      orgContexts: result.orgContexts || [],
      activeOrganizationPublicId: null,
      message: null,
    };
    setSession(next);
    return next;
  }, [handleSessionExpired]);

  const register = useCallback((input) => authApi.register(input), []);

  // Nothing a person saw outlives their session in this tab.
  useEffect(() => { if (session.status !== 'authenticated') forgetPages(); }, [session.status]);

  const logout = useCallback(async ({ allDevices = false } = {}) => {
    advanceAccessTokenSessionGeneration();
    sessionEpochRef.current += 1;
    let failed = false;
    try {
      if (allDevices) await authApi.logoutAll();
      else await authApi.logout();
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      setAccessToken(null);
      invalidateOrganizationRequests();
      // signedOut: the next person to sign in must not be sent to this person's last page.
      setSession({ ...anonymousSession(
        failed ? t('Máy chủ chưa xác nhận đăng xuất. Dữ liệu phiên trên trình duyệt đã được xóa; vui lòng kiểm tra kết nối rồi đăng nhập lại.') : null,
      ), signedOut: true });
    }
  }, []);

  /** The server ends every session, this one included, and hands this browser a new one. */
  const changePassword = useCallback(async (input) => {
    const result = await authApi.changePassword(input);
    advanceAccessTokenSessionGeneration();
    sessionEpochRef.current += 1;
    setAccessToken(result.accessToken);
  }, []);

  const closeAccount = useCallback(async (currentPassword) => {
    const result = await authApi.deleteAccount(currentPassword);
    advanceAccessTokenSessionGeneration();
    sessionEpochRef.current += 1;
    setAccessToken(null);
    invalidateOrganizationRequests();
    setSession({ ...anonymousSession(t('Tài khoản của bạn đã được đóng và không thể đăng nhập nữa.')), signedOut: true });
    return result;
  }, []);

  const setActiveOrganizationPublicId = useCallback((organizationPublicId) => {
    const allowed = !organizationPublicId || session.orgContexts.some((context) =>
      context.organizationPublicId === organizationPublicId &&
      String(context.organizationStatus || '').toLowerCase() === 'approved',
    );
    if (!allowed) return false;
    invalidateOrganizationRequests();
    setSession((current) => ({ ...current, activeOrganizationPublicId: organizationPublicId || null, message: null }));
    return true;
  }, [session.orgContexts]);

  // Brings roles and organizations up to date without moving the person or interrupting their work.
  const syncContexts = useCallback(async () => {
    const requestEpoch = sessionEpochRef.current;
    try {
      const contexts = await getMyContexts({ background: true });
      setSession((current) => {
        if (sessionEpochRef.current !== requestEpoch || current.status !== 'authenticated') return current;
        const orgContexts = contexts.orgContexts || [];
        const stillThere = orgContexts.some((context) => context.organizationPublicId === current.activeOrganizationPublicId && context.organizationStatus === 'approved');
        return { ...current, platformRoles: contexts.platformRoles || [], orgContexts, activeOrganizationPublicId: stillThere ? current.activeOrganizationPublicId : null };
      });
    } catch { /* the next page that needs the new roles asks again */ }
  }, []);

  const retrySessionRecovery = useCallback(async () => {
    advanceAccessTokenSessionGeneration();
    sessionEpochRef.current += 1;
    setSession((current) => ({ ...current, status: 'initializing', message: null }));
    initializationRef.current = null;
    const restored = await restoreSession();
    setSession(restored);
  }, [restoreSession]);

  // While the server cannot be reached, keep asking in the background, less and less often, and at once
  // when the browser comes back online. The screen changes only when the answer does.
  useEffect(() => {
    if (session.status !== 'recovery') return undefined;
    let timer;
    let stopped = false;
    let delay = RECOVERY_RETRY_MIN_MS;
    const epoch = sessionEpochRef.current;
    const attempt = async () => {
      clearTimeout(timer);
      const restored = await restoreSession();
      if (stopped || sessionEpochRef.current !== epoch) return;
      if (restored.status !== 'recovery') { setSession(restored); return; }
      const { tooManyRequests } = restored;
      setSession((current) => (current.tooManyRequests === tooManyRequests ? current : { ...current, tooManyRequests }));
      delay = tooManyRequests ? RECOVERY_RETRY_MAX_MS : Math.min(delay * 2, RECOVERY_RETRY_MAX_MS);
      timer = setTimeout(attempt, delay);
    };
    timer = setTimeout(attempt, delay);
    window.addEventListener('online', attempt);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('online', attempt);
    };
  }, [restoreSession, session.status]);

  const value = useMemo(() => ({
    ...session,
    login,
    register,
    logout,
    changePassword,
    closeAccount,
    clearSuspendedState,
    setActiveOrganizationPublicId,
    syncContexts,
    retrySessionRecovery,
    refreshContexts,
  }), [session, login, register, logout, changePassword, closeAccount, clearSuspendedState, setActiveOrganizationPublicId, syncContexts, retrySessionRecovery, refreshContexts]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider');
  return value;
}
