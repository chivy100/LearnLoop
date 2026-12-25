/** The organization a page belongs to, read from its address; null outside /orgs/... pages. */
export function orgIdFromPath(pathname) {
  const match = /^\/orgs\/([^/]+)/.exec(String(pathname || ''));
  return match ? decodeURIComponent(match[1]) : null;
}

/** Leaving an organization's workspace must also leave its pages, or its data stays on screen. */
export function mustLeavePage(pathname, selectedOrgId) {
  const pageOrg = orgIdFromPath(pathname);
  return pageOrg !== null && pageOrg !== selectedOrgId;
}
