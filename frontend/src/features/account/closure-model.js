/**
 * What stops an account from being closed right now. Mirrors the server, which checks again when the account
 * is closed. A group without another owner stops the owner; a Platform Admin picks a successor instead.
 */
export function closureBlockers(preview, { self = false } = {}) {
  const blockers = [];
  if (preview.holdsPlatformAdmin) blockers.push({ code: 'platform_admin', names: [] });
  const alone = preview.organizations.filter((item) => item.onlyAdmin).map((item) => item.name);
  if (alone.length > 0) blockers.push({ code: 'only_org_admin', names: alone });
  const groups = preview.groups.filter((group) => group.outcome === 'transfer').map((group) => group.name);
  if (self && groups.length > 0) blockers.push({ code: 'group_owner', names: groups });
  return blockers;
}
