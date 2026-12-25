/** Deterministic, explainable classification. This does not infer proficiency targets. */
export function buildDeterministicGap({ requirements, userSkills }) {
  const bySkill = new Map(userSkills.map((skill) => [String(skill.canonical_skill_id), skill]));
  const items = requirements.map((required) => {
    const skill = bySkill.get(String(required.canonical_skill_id));
    // The approved taxonomy schema has no required proficiency target. Only
    // report statuses grounded in absence or self-report; leave comparison
    // unresolved for assessed/verified skills until a target is defined.
    const status = !skill ? 'missing' : skill.verification_status === 'self_reported' && !skill.has_evidence ? 'partially_met' : null;
    const evidenceState = !skill ? 'not_recorded' : skill.verification_status;
    const confidence = !skill ? 'none' : skill.verification_status === 'verified' || (skill.verification_status === 'assessed' && skill.has_approved_evidence) ? 'high' : skill.verification_status === 'assessed' || skill.has_evidence ? 'medium' : 'low';
    return {
      canonicalSkillId: String(required.canonical_skill_id), code: required.code, name: required.name,
      importance: required.importance_tier, weightPct: Number(required.weight_pct), status, evidenceState, confidence,
      proficiencyLevel: skill?.proficiency_level ?? null, verificationStatus: skill?.verification_status ?? null,
      dataMissing: !skill ? 'No skill has been added to your profile.' : skill.verification_status === 'self_reported' && !skill.has_evidence ? 'Self-reported only; no active evidence or skill check is recorded.' : null,
    };
  });
  return Object.freeze({
    items,
    formula: 'Missing and unsubstantiated self-reported skills are identified; recorded assessment state and confidence are shown separately. Proficiency comparison remains unresolved because no target level is present in the canonical role_skill_requirements schema.',
    limitations: Object.freeze([
      'Role requirements contain importance and weight but no target proficiency level; no skill is marked met or compared to a proficiency threshold.',
      'Deterministic only. AI-UC-03 is disabled and no journal content is read.',
    ]),
  });
}
