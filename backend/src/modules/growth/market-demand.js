/**
 * What postings for a role mention, counted in SQL. Real and demo records are counted
 * apart and never added together. It informs the learner; it is not a curated role requirement and
 * carries no weight or target level.
 */
const ROLE_POSTINGS = `FROM job_postings j JOIN data_sources s ON s.id = j.data_source_id
  WHERE j.canonical_role_id = ? AND s.source_kind = ? AND j.is_active = 1 AND s.status = 'verified_active'`;

export async function loadMarketDemand(tx, input) {
  return { real: await demandOf(tx, 'real', input), demo: await demandOf(tx, 'synthetic', input) };
}

async function demandOf(tx, sourceKind, { roleId, requirements, userSkills }) {
  const [totals] = await tx.execute(`SELECT COUNT(*) AS total ${ROLE_POSTINGS}`, [roleId, sourceKind]);
  const sampleSize = Number(totals?.[0]?.total ?? 0);
  if (!sampleSize) return { sampleSize: 0, skills: [] };
  const [rows] = await tx.execute(
    `SELECT cs.id, cs.name, COUNT(DISTINCT p.id) AS postings
       FROM (SELECT j.id ${ROLE_POSTINGS}) p
       JOIN job_posting_skills js ON js.job_posting_id = p.id
       JOIN canonical_skills cs ON cs.id = js.canonical_skill_id AND cs.status = 'active'
      GROUP BY cs.id, cs.name ORDER BY postings DESC, cs.name ASC LIMIT 10`, [roleId, sourceKind],
  );
  const owned = new Set(userSkills.map((skill) => String(skill.canonical_skill_id)));
  const required = new Set(requirements.map((skill) => String(skill.canonical_skill_id)));
  return {
    sampleSize,
    skills: rows.map((row) => ({
      canonicalSkillId: String(row.id),
      name: row.name,
      postings: Number(row.postings),
      sharePct: Math.round((Number(row.postings) / sampleSize) * 100),
      inProfile: owned.has(String(row.id)),
      required: required.has(String(row.id)),
    })),
  };
}
