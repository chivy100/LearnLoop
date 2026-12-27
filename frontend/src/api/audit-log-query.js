export function buildAuditLogUrl(path, query = {}) {
  const params = new URLSearchParams();
  for (const key of ['dateFrom', 'dateTo', 'actionType', 'outcome', 'limit', 'offset', 'q', 'qActions', 'qTargetTypes', 'sortBy', 'sortOrder']) {
    const value = query[key];
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const suffix = params.toString();
  return `${path}${suffix ? `?${suffix}` : ''}`;
}
