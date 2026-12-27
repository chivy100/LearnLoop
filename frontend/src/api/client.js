import axios from 'axios';
import { createApiClient } from './client-core.js';
import { nameClosedAccounts } from './closed-accounts.js';
import { getAccessToken, getAccessTokenSessionGeneration, setAccessToken } from './session-token.js';
const mockEnabled = Boolean(import.meta.env?.DEV) && __LEARNLOOP_MOCK_API__;
const adapter = mockEnabled ? (await import('./mock-adapter.js')).createMockAdapter(axios) : undefined;
const lifecycleHandlers = {
  onSessionExpired: () => {},
  onSessionRecoveryNeeded: () => {},
  onOrganizationContextInvalid: () => {},
};

const api = createApiClient({
  axios,
  adapter,
  baseURL: '/api/v1',
  getAccessToken,
  setAccessToken,
  getSessionGeneration: getAccessTokenSessionGeneration,
  onSessionExpired: (error) => lifecycleHandlers.onSessionExpired(error),
  onSessionRecoveryNeeded: (error) => lifecycleHandlers.onSessionRecoveryNeeded(error),
  onOrganizationContextInvalid: (code, error) => lifecycleHandlers.onOrganizationContextInvalid(code, error),
});

export const apiClient = api.client;
apiClient.interceptors.response.use((response) => {
  response.data = nameClosedAccounts(response.data);
  return response;
});
export const isMockApi = Boolean(mockEnabled);

export function setApiLifecycleHandlers(handlers = {}) {
  lifecycleHandlers.onSessionExpired = handlers.onSessionExpired || (() => {});
  lifecycleHandlers.onSessionRecoveryNeeded = handlers.onSessionRecoveryNeeded || (() => {});
  lifecycleHandlers.onOrganizationContextInvalid = handlers.onOrganizationContextInvalid || (() => {});
}
