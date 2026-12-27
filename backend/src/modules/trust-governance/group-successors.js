const SUCCESSOR_LIMIT = 50;

/** Who may take over each group, for a screen. The change itself checks the choice again under lock. */
async function withCandidates(tx, repository, groups, { excludedUserPublicId = '', search = '' }) {
  const term = search.normalize('NFC').trim().toLocaleLowerCase('en-US');
  const items = [];
  for (const group of groups) {
    const find = (filter, limit) => repository.listGroupSuccessorCandidates(tx, { groupId: group.id, excludedUserPublicId, term: filter, limit });
    const everyone = await find('', SUCCESSOR_LIMIT + 1);
    // Another owner keeps the group running.
    if (everyone[0]?.roleCode === 'group_owner') continue;
    const matching = term ? await find(term, SUCCESSOR_LIMIT + 1) : everyone;
    items.push({
      groupPublicId: group.groupPublicId,
      groupName: group.groupName,
      willArchive: everyone.length === 0,
      candidates: matching.slice(0, SUCCESSOR_LIMIT).map((row) => ({ userPublicId: row.userPublicId, displayName: row.displayName })),
      hasMore: matching.length > SUCCESSOR_LIMIT,
    });
  }
  return items;
}

/** Groups that need a new owner when this person goes: everywhere, or inside one organization. */
export async function listSuccessorChoices(tx, repository, { userPublicId, organizationId = null, search }) {
  return withCandidates(tx, repository, await repository.listSoleOwnedGroups(tx, { userPublicId, organizationId }), { excludedUserPublicId: userPublicId, search });
}

export async function listOwnerlessChoices(tx, repository, groups, { search }) {
  const items = await withCandidates(tx, repository, groups, { search });
  return items.map(({ willArchive, ...item }) => ({ ...item, hasCandidates: !willArchive }));
}
