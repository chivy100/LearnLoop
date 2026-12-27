const CSRF_HEADER = 'X-CSRF-Protection';
const REFRESHABLE_CODES = new Set(['TOKEN_EXPIRED', 'UNAUTHORIZED']);
const TERMINAL_SESSION_CODES = new Set([
  'ACCOUNT_PENDING_VERIFICATION',
  'ACCOUNT_SUSPENDED',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
  'TOKEN_REUSE_DETECTED',
  'TOKEN_VERSION_STALE',
]);
const REPLAY_SAFE_METHODS = new Set(['get', 'head', 'options']);
const CONTEXT_INVALID_CODES = new Set(['MEMBERSHIP_REVOKED', 'ORG_SUSPENDED', 'ROLE_CONTEXT_STALE']);
const COOKIE_LIFECYCLE_PATHS = new Set([
  '/auth/login',
  '/auth/refresh',
  '/auth/logout',
  '/auth/logout-all',
  '/users/me/delete-request',
]);
const BEARER_EXEMPT_AUTH_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/verify-email',
  '/auth/verify-email/resend',
  '/auth/refresh',
  '/auth/logout',
  '/auth/password-reset/request',
  '/auth/password-reset/confirm',
]);

function normalizedPath(config) {
  try {
    const base = config.baseURL || 'http://learnloop.local';
    return new URL(config.url || '', base).pathname.replace(/\/$/, '') || '/';
  } catch {
    return String(config.url || '').split('?')[0];
  }
}

function setHeader(headers, name, value) {
  if (typeof headers?.set === 'function') headers.set(name, value);
  else {
    headers ??= {};
    headers[name] = value;
  }
  return headers;
}

function errorCode(error) {
  return error?.response?.data?.error?.code;
}

function isAuthEndpoint(path) {
  return path.startsWith('/auth/');
}

function isAuthenticationFailure(error) {
  return error?.response?.status === 401 && REFRESHABLE_CODES.has(errorCode(error));
}

export function createApiClient({
  axios,
  adapter,
  baseURL = '/api/v1',
  getAccessToken,
  setAccessToken,
  getSessionGeneration = () => 0,
  onSessionExpired = () => {},
  onSessionRecoveryNeeded = () => {},
  onOrganizationContextInvalid = () => {},
} = {}) {
  if (!axios?.create || typeof getAccessToken !== 'function' || typeof setAccessToken !== 'function') {
    throw new TypeError('createApiClient requires Axios and in-memory token accessors');
  }

  const adapterConfig = adapter ? { adapter } : {};
  const rawClient = axios.create({ baseURL, withCredentials: true, ...adapterConfig });
  const client = axios.create({
    baseURL,
    withCredentials: true,
    headers: { Accept: 'application/json' },
    ...adapterConfig,
  });
  const requestState = new WeakMap();
  let refreshPromise = null;
  let refreshSessionGeneration = null;
  let refreshVersion = 0;

  client.interceptors.request.use((config) => {
    const path = normalizedPath(config).replace(/^\/api\/v1/, '') || '/';
    const method = String(config.method || 'get').toLowerCase();
    const isFormData = typeof FormData !== 'undefined' && config.data instanceof FormData;
    if (isFormData) {
      config.headers = setHeader(config.headers, 'Content-Type', undefined);
    } else if (['post', 'put', 'patch', 'delete'].includes(method)) {
      config.headers = setHeader(config.headers, 'Content-Type', 'application/json');
    }
    if (COOKIE_LIFECYCLE_PATHS.has(path)) {
      config.headers = setHeader(config.headers, CSRF_HEADER, '1');
    }
    const token = getAccessToken();
    requestState.set(config, {
      refreshVersion,
      sessionGeneration: getSessionGeneration(),
    });
    if (token && !BEARER_EXEMPT_AUTH_PATHS.has(path)) {
      config.headers = setHeader(config.headers, 'Authorization', `Bearer ${token}`);
    }
    return config;
  });

  async function refreshAccessToken() {
    if (!refreshPromise) {
      const startedInSessionGeneration = getSessionGeneration();
      refreshSessionGeneration = startedInSessionGeneration;
      const attemptRefresh = async (retried = false) => {
        try {
          return await rawClient.post('/auth/refresh', undefined, { headers: { [CSRF_HEADER]: '1', 'Content-Type': 'application/json' } });
        } catch (refreshError) {
          const status = refreshError?.response?.status;
          const refreshCode = errorCode(refreshError);
          if (!retried && status === 409 && refreshCode === 'CONCURRENT_REFRESH_RETRY') {
            const retryAfterHeader = Number(refreshError?.response?.headers?.['retry-after']);
            const delayMs = Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
              ? Math.min(retryAfterHeader * 1000, 2000)
              : 1000;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            return attemptRefresh(true);
          }
          throw refreshError;
        }
      };
      refreshPromise = attemptRefresh(false)
        .then((response) => {
          if (getSessionGeneration() !== startedInSessionGeneration) {
            throw new Error('Session changed while access token refresh was in progress');
          }
          const token = response?.data?.data?.accessToken;
          if (typeof token !== 'string' || token.length === 0) {
            throw new Error('Refresh response did not contain an access token');
          }
          setAccessToken(token);
          refreshVersion += 1;
          return token;
        })
        .catch((error) => {
          if (getSessionGeneration() === startedInSessionGeneration) {
            setAccessToken(null);
            const status = error?.response?.status;
            const code = errorCode(error);
            if (status === 401 || (status === 403 && TERMINAL_SESSION_CODES.has(code))) {
              onSessionExpired(error);
            } else {
              onSessionRecoveryNeeded(error);
            }
          }
          throw error;
        })
        .finally(() => {
          refreshPromise = null;
          refreshSessionGeneration = null;
        });
    } else if (refreshSessionGeneration !== getSessionGeneration()) {
      return Promise.reject(new Error('A previous session refresh is still completing'));
    }
    return refreshPromise;
  }

  client.interceptors.response.use(
    (response) => response,
    async (error) => {
      const config = error?.config;
      const path = normalizedPath(config || {}).replace(/^\/api\/v1/, '') || '/';
      const code = errorCode(error);
      const requestStateForError = config ? requestState.get(config) : null;
      if (
        !isAuthEndpoint(path) && error?.response?.status === 403 &&
        (code === 'ACCOUNT_PENDING_VERIFICATION' || code === 'ACCOUNT_SUSPENDED')
      ) {
        setAccessToken(null);
        onSessionExpired(error);
      }
      if (!isAuthEndpoint(path) && error?.response?.status === 401 && TERMINAL_SESSION_CODES.has(code)) {
        setAccessToken(null);
        onSessionExpired(error);
      }
      if (!isAuthEndpoint(path) && error?.response?.status === 403 && CONTEXT_INVALID_CODES.has(code)) {
        onOrganizationContextInvalid(code, error);
      }
      if (
        !config ||
        config._learnloopRefreshAttempted ||
        isAuthEndpoint(path) ||
        !isAuthenticationFailure(error)
      ) {
        return Promise.reject(error);
      }

      config._learnloopRefreshAttempted = true;
      if (requestStateForError?.sessionGeneration !== undefined &&
          requestStateForError.sessionGeneration !== getSessionGeneration()) {
        return Promise.reject(error);
      }

      const requestMethod = String(config.method || 'get').toLowerCase();
      const currentToken = getAccessToken();
      if (requestStateForError && requestStateForError.refreshVersion < refreshVersion) {
        if (!currentToken || !REPLAY_SAFE_METHODS.has(requestMethod)) {
          return Promise.reject(error);
        }
        config.headers = setHeader(config.headers, 'Authorization', `Bearer ${currentToken}`);
        return client.request(config);
      }

      try {
        const token = await refreshAccessToken();
        if (!REPLAY_SAFE_METHODS.has(requestMethod)) {
          return Promise.reject(error);
        }
        config.headers = setHeader(config.headers, 'Authorization', `Bearer ${token}`);
        return client.request(config);
      } catch {
        return Promise.reject(error);
      }
    },
  );

  return Object.freeze({ client, refreshAccessToken });
}
