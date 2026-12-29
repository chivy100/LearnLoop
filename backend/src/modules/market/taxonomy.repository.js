import { runListQuery, withPagination } from '../../shared/list-query.js';
import { AppError } from '../../shared/errors/app-error.js';
import { nameKey } from '../../shared/text-key.js';
import { runTransactionWithDeadlockRetry } from '../trust-governance/authz-tx.js';

const requireTx = (tx) => { if (!tx || typeof tx.execute !== 'function') throw new TypeError('Taxonomy repository requires an active transaction'); };
const roleDto = (r) => Object.freeze({ id: String(r.id), code: r.code, name: r.name, domainTrack: r.domain_track, status: r.status, replacedByRoleId: r.replaced_by_role_id == null ? null : String(r.replaced_by_role_id), createdAt: r.created_at, updatedAt: r.updated_at });
const skillDto = (r) => Object.freeze({ id: String(r.id), code: r.code, name: r.name, category: r.category, status: r.status, replacedBySkillId: r.replaced_by_skill_id == null ? null : String(r.replaced_by_skill_id), createdAt: r.created_at, updatedAt: r.updated_at });
const aliasDto = (r) => Object.freeze({ id: String(r.id), canonicalSkillId: String(r.canonical_skill_id), alias: r.alias_display, normalized: r.alias_normalized, createdAt: r.created_at });
const json = (value) => (value == null ? {} : typeof value === 'object' ? value : JSON.parse(value));
const text = (value) => (value == null ? null : String(value));
const proposalDto = (r) => Object.freeze({
  id: String(r.id), proposalKind: r.proposal_kind, proposedTerm: r.proposed_term, targetSkillId: text(r.target_skill_id), targetRoleId: text(r.target_role_id),
  targetSkillName: r.target_skill_name ?? null, targetRoleName: r.target_role_name ?? null, change: json(r.change_json),
  originType: r.origin_type, status: r.status, reviewNote: r.review_note, createdAt: r.created_at, reviewedAt: r.reviewed_at,
  proposedByUserId: text(r.proposed_by_user_id), proposedByName: r.proposed_by_name ?? null, reviewedByName: r.reviewed_by_name ?? null,
});
const PROPOSAL_SELECT = `SELECT p.id, p.proposal_kind, p.proposed_term, p.target_skill_id, p.target_role_id, p.change_json, p.origin_type, p.status,
    p.review_note, p.created_at, p.reviewed_at, p.proposed_by_user_id, proposer.display_name AS proposed_by_name,
    reviewer.display_name AS reviewed_by_name, skill.name AS target_skill_name, role.name AS target_role_name
  FROM taxonomy_proposals p
  LEFT JOIN users proposer ON proposer.id = p.proposed_by_user_id
  LEFT JOIN users reviewer ON reviewer.id = p.reviewed_by_user_id
  LEFT JOIN canonical_skills skill ON skill.id = p.target_skill_id
  LEFT JOIN canonical_roles role ON role.id = p.target_role_id`;

export function createTaxonomyRepository({ dbGateway, logger = null } = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') throw new Error('Taxonomy requires a transaction-capable DbGateway');
  /** `retrySafe` is for reads only: a deadlock then repeats the whole transaction. */
  async function withPlatformAdmin(actorId, callback, { retrySafe = false } = {}) {
    if (actorId == null) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    const operation = async (tx) => {
      const [rows] = await tx.execute(`SELECT u.id FROM users u JOIN platform_role_grants p ON p.user_id = u.id WHERE u.id = ? AND u.status = 'active' AND p.role_code = 'platform_admin' AND p.status = 'active' ORDER BY p.id LIMIT 1 FOR UPDATE`, [actorId]);
      if (!rows[0]) throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Platform Admin access is required' });
      return callback(tx, String(rows[0].id));
    };
    return runTransactionWithDeadlockRetry({ dbGateway, operation, retrySafe, logger, logContext: 'Taxonomy read' });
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
      requireTx(tx); const normalized = nameKey(value.alias);
      const [matches] = await tx.execute('SELECT id FROM canonical_skills WHERE id = ? AND status = \'active\' LIMIT 1 FOR UPDATE', [value.canonicalSkillId]);
      if (!matches[0]) throw new AppError({ statusCode: 422, code: 'INVALID_REFERENCE', message: 'An active canonical skill is required' });
      const [skills] = await tx.execute('SELECT name, code FROM canonical_skills FOR UPDATE');
      if (skills.some((row) => nameKey(row.name) === normalized || nameKey(row.code) === normalized)) throw new AppError({ statusCode: 409, code: 'TAXONOMY_CONFLICT', message: 'An alias cannot duplicate a canonical name or code' });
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
    async lockPendingProposals(tx) {
      requireTx(tx);
      const [rows] = await tx.execute("SELECT id, proposal_kind, proposed_term, target_skill_id, target_role_id, change_json FROM taxonomy_proposals WHERE status = 'pending_human_review' FOR UPDATE");
      return rows.map((row) => ({ id: String(row.id), proposalKind: row.proposal_kind, term: row.proposed_term, targetRoleId: text(row.target_role_id), targetSkillId: text(row.target_skill_id), change: json(row.change_json) }));
    },
    async insertProposal(tx, actorId, { proposalKind, term, targetRoleId, targetSkillId, change }) {
      requireTx(tx);
      const [result] = await tx.execute("INSERT INTO taxonomy_proposals (proposal_kind, proposed_term, target_skill_id, target_role_id, change_json, origin_type, proposed_by_user_id) VALUES (?, ?, ?, ?, ?, 'manual', ?)", [proposalKind, term, targetSkillId, targetRoleId, JSON.stringify(change), actorId]);
      if (result?.affectedRows !== 1) throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Taxonomy proposal could not be created' });
      return this.findProposal(tx, String(result.insertId));
    },
    async findProposal(tx, id, { forUpdate = false } = {}) {
      requireTx(tx);
      // Lock the proposal row alone; the joined names are read without locks.
      if (forUpdate) await tx.execute('SELECT id FROM taxonomy_proposals WHERE id = ? FOR UPDATE', [id]);
      const [rows] = await tx.execute(`${PROPOSAL_SELECT} WHERE p.id = ?`, [id]);
      return rows[0] ? proposalDto(rows[0]) : null;
    },
    async listProposals(tx, view, list = null) {
      requireTx(tx);
      const where = view === 'decided' ? "p.status <> 'pending_human_review'" : "p.status = 'pending_human_review'";
      const select = `${PROPOSAL_SELECT} WHERE ${where}`;
      const found = list ? await runListQuery(tx, select, [], list) : null;
      const order = view === 'decided' ? 'ORDER BY p.reviewed_at DESC, p.id DESC LIMIT 100' : 'ORDER BY p.created_at ASC, p.id ASC';
      const rows = found ? found.rows : (await tx.execute(`${select} ${order}`))[0];
      return withPagination(rows.map(proposalDto), found?.pagination);
    },
    async closeProposal(tx, id, { status, reviewerId = null, reviewNote = null, targetRoleId = null, targetSkillId = null }) {
      requireTx(tx);
      const [updated] = await tx.execute("UPDATE taxonomy_proposals SET status = ?, target_skill_id = ?, target_role_id = ?, reviewed_by_user_id = ?, review_note = ?, reviewed_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'pending_human_review'", [status, targetSkillId, targetRoleId, reviewerId, reviewNote, id]);
      if (updated?.affectedRows !== 1) throw new AppError({ statusCode: 409, code: 'TAXONOMY_PROPOSAL_ALREADY_REVIEWED', message: 'This taxonomy proposal changed during review' });
    },
    async platformAdminIds(tx) {
      requireTx(tx);
      const [rows] = await tx.execute("SELECT DISTINCT u.id FROM users u JOIN platform_role_grants g ON g.user_id = u.id WHERE u.status = 'active' AND g.role_code = 'platform_admin' AND g.status = 'active'");
      return rows.map((row) => String(row.id));
    },
    async restore(tx, kind, id) {
      requireTx(tx);
      const table = kind === 'role' ? 'canonical_roles' : 'canonical_skills';
      const column = kind === 'role' ? 'replaced_by_role_id' : 'replaced_by_skill_id';
      const [r] = await tx.execute(`UPDATE ${table} SET status = 'active', ${column} = NULL, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'deprecated'`, [id]);
      if (r?.affectedRows !== 1) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Retired entry was not found' });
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
