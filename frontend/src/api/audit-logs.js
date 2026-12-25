import { apiClient } from './client.js';
import { buildAuditLogUrl } from './audit-log-query.js';

async function list(path, query, { signal } = {}) {
  const response = await apiClient.get(buildAuditLogUrl(path, query), { signal });
  return { items: response.data.data, pagination: response.data.pagination };
}

export const listOrganizationAuditLogs = (orgId, query, options) => list(`/orgs/${encodeURIComponent(orgId)}/audit-logs`, query, options);
export const listPlatformAuditLogs = (query, options) => list('/platform-admin/audit-logs', query, options);
