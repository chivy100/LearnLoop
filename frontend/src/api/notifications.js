import { apiClient } from './client.js';

const PATH = '/me/notifications';
const dataOf = (response) => response.data.data;

/** Asked again and again in the background, so it never prolongs or ends the session. */
export const getNotificationSummary = () => apiClient.get(`${PATH}/summary`, { background: true }).then(dataOf);

export async function listNotifications({ before = null, unreadOnly = false, signal } = {}) {
  const response = await apiClient.get(PATH, { signal, params: { ...(before ? { before } : {}), ...(unreadOnly ? { unread: 'true' } : {}) } });
  return { items: response.data.data, nextBefore: response.data.pagination?.nextBefore ?? null };
}

/** Marks some notices, or everything up to one of them, and answers with the new counts. */
export const markNotificationsRead = (selection) => apiClient.post(`${PATH}/read`, selection).then(dataOf);
