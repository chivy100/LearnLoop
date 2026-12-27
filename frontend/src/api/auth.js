import { apiClient } from './client.js';
import { refreshInTurn } from './client-core.js';

function dataOf(response) {
  return response.data.data;
}

export const authApi = Object.freeze({
  register: (input) => apiClient.post('/auth/register', input).then(dataOf),
  verifyEmail: (token) => apiClient.post('/auth/verify-email', { token }).then(dataOf),
  resendVerification: (email) => apiClient.post('/auth/verify-email/resend', { email }).then(dataOf),
  login: (input) => apiClient.post('/auth/login', input).then(dataOf),
  refresh: () => refreshInTurn(() => apiClient.post('/auth/refresh')).then(dataOf),
  logout: () => apiClient.post('/auth/logout', {}).then(dataOf),
  logoutAll: () => apiClient.post('/auth/logout-all', {}).then(dataOf),
  changePassword: (input) => apiClient.post('/users/me/password', input).then(dataOf),
  closurePreview: ({ signal } = {}) => apiClient.get('/users/me/closure-preview', { signal }).then(dataOf),
  deleteAccount: (currentPassword) => apiClient.post('/users/me/delete-request', { confirmation: true, currentPassword }).then(dataOf),
  requestPasswordReset: (email) => apiClient.post('/auth/password-reset/request', { email }).then(dataOf),
  confirmPasswordReset: (input) => apiClient.post('/auth/password-reset/confirm', input).then(dataOf),
});
