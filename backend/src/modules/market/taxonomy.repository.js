import { runListQuery, withPagination } from '../../shared/list-query.js';
import { AppError } from '../../shared/errors/app-error.js';

const requireTx = (tx) => { if (!tx || typeof tx.execute !== 'function') throw new TypeError('Taxonomy repository requires an active transaction'); };
const roleDto = (r) => Object.freeze({ id: String(r.id), code: r.code, name: r.name, domainTrack: r.domain_track, status: r.status, replacedByRoleId: r.replaced_by_role_id == null ? null : String(r.replaced_by_role_id), createdAt: r.created_at, updatedAt: r.updated_at });
const skillDto = (r) => Object.freeze({ id: String(r.id), code: r.code, name: r.name, category: r.category, status: r.status, replacedBySkillId: r.replaced_by_skill_id == null ? null : String(r.replaced_by_skill_id), createdAt: r.created_at, updatedAt: r.updated_at });
const aliasDto = (r) => Object.freeze({ id: String(r.id), canonicalSkillId: String(r.canonical_skill_id), alias: r.alias_display, normalized: r.alias_normalized, createdAt: r.created_at });
const proposalDto = (r) => Object.freeze({ id: String(r.id), proposalKind: r.proposal_kind, proposedTerm: r.proposed_term, targetSkillId: r.target_skill_id == null ? null : String(r.target_skill_id), targetRoleId: r.target_role_id == null ? null : String(r.target_role_id), originType: r.origin_type, status: r.status, reviewNote: r.review_note, createdAt: r.created_at, reviewedAt: r.reviewed_at });

export function createTaxonomyRepository({ dbGateway } = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') throw new Error('Taxonomy requires a transaction-capable DbGateway');
  async function withPlatformAdmin(actorId, callback) {
    if (actorId == null) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    return dbGateway.withTransaction(async (tx) => {
      const [rows] = await tx.execute(`SELECT u.id FROM users u JOIN platform_role_grants p ON p.user_id = u.id WHERE u.id = ? AND u.status = 'active' AND p.role_code = 'platform_admin' AND p.status = 'active' ORDER BY p.id LIMIT 1 FOR UPDATE`, [actorId]);
      if (!rows[0]) throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Platform Admin access is required' });
      return callback(tx, String(rows[0].id));
    });
  }
  return Object.freeze({
    withRead: (callback) => dbGateway.withTransaction(callback),
    withPlatformAdmin,
    async list(tx, includeDeprecated = false) {
      requireTx(tx); const suffix = includeDeprecated ? '' : " WHERE status = 'active'";
      const [roles] = await tx.execute(`SELECT id, code, name, domain_track, status, replaced_by_role_id, created_at, updated_at FROM canonical_roles${suffix} ORDER BY domain_track, name, id`);
      const [skills] = await tx.execute(`SELECT id, code, name, category, status, replaced_by_skill_id, created_at, updated_at FROM canonical_skills${suffix} ORDER BY name, id`);
      const [aliases] = await tx.execute('SELECT id, canonical_skill_id, alias_normalized, alias_display, created_at FROM skill_aliases ORDER BY alias_normalized, id');
      const [requirements] = await tx.execute('SELECT canonical_role_id, canonical_skill_id, importance_tier, CAST(weight_pct AS DECIMAL(5,2)) AS weight_pct FROM role_skill_requirements ORDER BY canonical_role_id, canonical_skill_id');
      return Object.freeze({ roles: roles.map(roleDto), skills: skills.map(skillDto), aliases: aliases.map(aliasDto), requirements: requirements.map((r) => ({ canonicalRoleId: String(r.canonical_role_id), canonicalSkillId: String(r.canonical_skill_id), importanceTier: r.importance_tier, weightPct: Number(r.weight_pct) })) });
    },
    async createRole(tx, value) {
      requireTx(tx); const [r] = await tx.execute('INSERT INTO canonical_roles (code, name, domain_track) VALUES (?, ?, ?)', [value.code, value.name, value.domainTrack]);
      const [rows] = await tx.execute('SELECT id, code, name, domain_track, status, replaced_by_role_id, created_at, updated_at FROM canonical_roles WHERE id = LAST_INSERT_ID()');
      if (r?.affectedRows !== 1 || !rows[0]) throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Canonical role could not be created' }); return roleDto(rows[0]);
    },
    async createSkill(tx, value) {
      requireTx(tx); const [r] = await tx.execute('INSERT INTO canonical_skills (code, name, category) VALUES (?, ?, ?)', [value.code, value.name, value.category ?? null]);
      const [rows] = await tx.execute('SELECT id, code, name, category, status, replaced_by_skill_id, created_at, updated_at FROM canonical_skills WHERE id = LAST_INSERT_ID()');
      if (r?.affectedRows !== 1 || !rows[0]) throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Canonical skill could not be created' }); return skillDto(rows[0]);
    },
    async updateRole(tx, id, value) {
      requireTx(tx); const [result] = await tx.execute("UPDATE canonical_roles SET name = ?, domain_track = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'active'", [value.name, value.domainTrack, id]);
      if (result?.affectedRows !== 1) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Active canonical role was not found' });
      const [rows] = await tx.execute('SELECT id, code, name, domain_track, status, replaced_by_role_id, created_at, updated_at FROM canonical_roles WHERE id = ?', [id]); return roleDto(rows[0]);
    },
    async updateSkill(tx, id, value) {
      requireTx(tx); const [result] = await tx.execute("UPDATE canonical_skills SET name = ?, category = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'active'", [value.name, value.category ?? null, id]);
      if (result?.affectedRows !== 1) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Active canonical skill was not found' });
      const [rows] = await tx.execute('SELECT id, code, name, category, status, replaced_by_skill_id, created_at, updated_at FROM canonical_skills WHERE id = ?', [id]); return skillDto(rows[0]);
    },
    async addAlias(tx, actorId, value) {
      requireTx(tx); const normalized = value.alias.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
      const [matches] = await tx.execute('SELECT id FROM canonical_skills WHERE id = ? AND status = \'active\' LIMIT 1 FOR UPDATE', [value.canonicalSkillId]);
      if (!matches[0]) throw new AppError({ statusCode: 422, code: 'INVALID_REFERENCE', message: 'An active canonical skill is required' });
      const [canonicalConflict] = await tx.execute('SELECT id FROM canonical_skills WHERE LOWER(name) = ? OR LOWER(code) = ? LIMIT 1 FOR UPDATE', [normalized, normalized]);
      if (canonicalConflict[0]) throw new AppError({ statusCode: 409, code: 'TAXONOMY_CONFLICT', message: 'An alias cannot duplicate its canonical name or code' });
      const [r] = await tx.execute('INSERT INTO skill_aliases (canonical_skill_id, alias_normalized, alias_display, created_by_user_id) VALUES (?, ?, ?, ?)', [value.canonicalSkillId, normalized, value.alias, actorId]);
      const [rows] = await tx.execute('SELECT id, canonical_skill_id, alias_normalized, alias_display, created_at FROM skill_aliases WHERE id = LAST_INSERT_ID()');
      if (r?.affectedRows !== 1 || !rows[0]) throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Skill alias could not be created' }); return aliasDto(rows[0]);
    },
    async addRequirement(tx, value) {
      requireTx(tx); await tx.execute('INSERT INTO role_skill_requirements (canonical_role_id, canonical_skill_id, importance_tier, weight_pct) VALUES (?, ?, ?, ?)', [value.canonicalRoleId, value.canonicalSkillId, value.importanceTier, value.weightPct]);
      return value;
    },
    async removeAlias(tx, aliasId) {
      requireTx(tx); const [result] = await tx.execute('DELETE FROM skill_aliases WHERE id = ?', [aliasId]);
      if (result?.affectedRows !== 1) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Skill alias was not found' });
      return { id: aliasId, deleted: true };
    },
    async removeRequirement(tx, roleId, skillId) {
      requireTx(tx); const [result] = await tx.execute('DELETE FROM role_skill_requirements WHERE canonical_role_id = ? AND canonical_skill_id = ?', [roleId, skillId]);
      if (result?.affectedRows !== 1) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Role-skill requirement was not found' });
      return { canonicalRoleId: roleId, canonicalSkillId: skillId, deleted: true };
    },
    async createProposal(tx, actorId, value) {
      requireTx(tx);
      const normalizedTerm = value.proposedTerm.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
      const [pending] = await tx.execute(
        "SELECT id, proposed_term FROM taxonomy_proposals WHERE status = 'pending_human_review' AND proposal_kind = ? FOR UPDATE",
        [value.proposalKind],
      );
      const hasDuplicate = pending.some((row) => String(row.proposed_term ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US') === normalizedTerm);
      if (hasDuplicate) {
        throw new AppError({ statusCode: 409, code: 'TAXONOMY_CONFLICT', message: 'A pending taxonomy proposal with this term already exists' });
      }
      const [result] = await tx.execute('INSERT INTO taxonomy_proposals (proposal_kind, proposed_term, target_skill_id, origin_type, proposed_by_user_id) VALUES (?, ?, ?, \'manual\', ?)', [value.proposalKind, value.proposedTerm, value.targetSkillId ?? null, actorId]);
      const [rows] = await tx.execute('SELECT id, proposal_kind, proposed_term, target_skill_id, target_role_id, origin_type, status, review_note, created_at, reviewed_at FROM taxonomy_proposals WHERE id = LAST_INSERT_ID()');
      if (result?.affectedRows !== 1 || !rows[0]) throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Taxonomy proposal could not be created' }); return proposalDto(rows[0]);
    },
    async pendingProposals(tx, list = null) {
      requireTx(tx);
      const select = "SELECT id, proposal_kind, proposed_term, target_skill_id, target_role_id, origin_type, status, review_note, created_at, reviewed_at FROM taxonomy_proposals WHERE status = 'pending_human_review'";
      const found = list ? await runListQuery(tx, select, [], list) : null;
      const rows = found ? found.rows : (await tx.execute(`${select} ORDER BY created_at ASC, id ASC`))[0];
      return withPagination(rows.map(proposalDto), found?.pagination);
    },
    async reviewProposal(tx, actorId, id, decision) {
      requireTx(tx);
      const [found] = await tx.execute('SELECT id, proposal_kind, proposed_term, target_skill_id, target_role_id, proposed_by_user_id, status FROM taxonomy_proposals WHERE id = ? LIMIT 1 FOR UPDATE', [id]);
      const proposal = found[0];
      if (!proposal) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Taxonomy proposal was not found' });
      if (proposal.status !== 'pending_human_review') throw new AppError({ statusCode: 409, code: 'TAXONOMY_PROPOSAL_ALREADY_REVIEWED', message: 'This taxonomy proposal is no longer pending' });
      if (proposal.proposed_by_user_id != null && String(proposal.proposed_by_user_id) === String(actorId)) {
        throw new AppError({ statusCode: 403, code: 'RECUSAL_REQUIRED', message: 'You cannot review or approve a taxonomy proposal that you created' });
      }
      let targetRoleId = proposal.target_role_id == null ? null : String(proposal.target_role_id);
      let targetSkillId = proposal.target_skill_id == null ? null : String(proposal.target_skill_id);
      if (decision.decision === 'approve') {
        if (proposal.proposal_kind === 'alias_to_skill') {
          const result = await this.addAlias(tx, actorId, { canonicalSkillId: targetSkillId, alias: proposal.proposed_term }); targetSkillId = result.canonicalSkillId;
        } else {
          const termCode = proposal.proposed_term.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '').slice(0, 80).replace(/-$/u, '');
          if (termCode.length < 2) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Proposal term cannot produce a valid canonical code' });
          if (proposal.proposal_kind === 'new_skill') {
            const result = await this.createSkill(tx, { code: termCode, name: proposal.proposed_term, category: decision.category ?? null }); targetSkillId = result.id;
          } else {
            if (!decision.domainTrack) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'A V1 IT domain track is required to approve a role proposal' });
            const result = await this.createRole(tx, { code: termCode, name: proposal.proposed_term, domainTrack: decision.domainTrack }); targetRoleId = result.id;
          }
        }
      }
      const [updated] = await tx.execute("UPDATE taxonomy_proposals SET status = ?, target_skill_id = ?, target_role_id = ?, reviewed_by_user_id = ?, review_note = ?, reviewed_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'pending_human_review'", [decision.decision === 'approve' ? 'approved' : 'rejected', targetSkillId, targetRoleId, actorId, decision.reviewNote ?? null, id]);
      if (updated?.affectedRows !== 1) throw new AppError({ statusCode: 409, code: 'TAXONOMY_PROPOSAL_ALREADY_REVIEWED', message: 'This taxonomy proposal changed during review' });
      return { id, proposalKind: proposal.proposal_kind, status: decision.decision === 'approve' ? 'approved' : 'rejected', targetSkillId, targetRoleId };
    },
    async deprecate(tx, kind, id, replacementId) {
      requireTx(tx);
      if (kind === 'role') {
        if (replacementId !== null) { const [replacement] = await tx.execute("SELECT id FROM canonical_roles WHERE id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [replacementId]); if (!replacement[0]) throw new AppError({ statusCode: 422, code: 'INVALID_REFERENCE', message: 'Replacement role must be active' }); }
        const [r] = await tx.execute("UPDATE canonical_roles SET status = 'deprecated', replaced_by_role_id = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND id <> ? AND status = 'active'", [replacementId ?? null, id, replacementId ?? 0]);
        if (r?.affectedRows !== 1) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Active canonical role was not found' });
      } else {
        if (replacementId !== null) { const [replacement] = await tx.execute("SELECT id FROM canonical_skills WHERE id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [replacementId]); if (!replacement[0]) throw new AppError({ statusCode: 422, code: 'INVALID_REFERENCE', message: 'Replacement skill must be active' }); }
        const [r] = await tx.execute("UPDATE canonical_skills SET status = 'deprecated', replaced_by_skill_id = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND id <> ? AND status = 'active'", [replacementId ?? null, id, replacementId ?? 0]);
        if (r?.affectedRows !== 1) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Active canonical skill was not found' });
      }
      return { id, status: 'deprecated', replacementId: replacementId ?? null };
    },
  });
}
