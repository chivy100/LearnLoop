import { createGrowthRepository } from './growth.repository.js';

const defaultRepository = createGrowthRepository();

/**
 * What postings for a role mention, counted via the repository. Real and demo records are counted
 * apart and never added together. It informs the learner; it is not a curated role requirement and
 * carries no weight or target level.
 */
export async function loadMarketDemand(tx, input, { repository = defaultRepository } = {}) {
  return {
    real: await demandOf(tx, repository, 'real', input),
    demo: await demandOf(tx, repository, 'synthetic', input),
  };
}

async function demandOf(tx, repository, sourceKind, { roleId, requirements, userSkills }) {
  const sampleSize = await repository.countRolePostings(tx, roleId, sourceKind);
  if (!sampleSize) return { sampleSize: 0, skills: [] };
  const rows = await repository.listRolePostingSkillDemand(tx, roleId, sourceKind);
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
