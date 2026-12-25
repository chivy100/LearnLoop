const key = (value) => String(value).normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

/** What the reference list would add: existing skills and aliases are left exactly as they are. */
export function planReferenceImport({ skills, aliases }, reference) {
  const names = new Set(skills.flatMap((s) => [key(s.name), key(s.code)]));
  const byName = new Map(skills.map((s) => [key(s.name), s]));
  const codes = new Set(skills.map((s) => key(s.code)));
  const taken = new Set(aliases.map((a) => key(a.alias)));
  const plan = { skills: [], aliases: [] };
  for (const entry of reference.skills) {
    let skillName = byName.get(key(entry.name))?.name;
    if (!skillName) {
      // An alias or code already used elsewhere means the admin has modelled this skill differently.
      if (taken.has(key(entry.name)) || codes.has(key(entry.code))) continue;
      plan.skills.push({ code: entry.code, name: entry.name, category: entry.category });
      names.add(key(entry.name));
      names.add(key(entry.code));
      skillName = entry.name;
    }
    for (const alias of entry.aliases) {
      if (names.has(key(alias)) || taken.has(key(alias))) continue;
      plan.aliases.push({ alias, skillName });
      taken.add(key(alias));
    }
  }
  return plan;
}
