export function buildPlatformAdminListUrl(path, query) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== undefined && value !== '') params.set(key, String(value));
  }
  const suffix = params.toString();
  return `${path}${suffix ? `?${suffix}` : ''}`;
}
