import { parseListQuery } from '../../shared/list-query.js';
import { AppError, mapZodError } from '../../shared/errors/app-error.js';
import { aliasSchema, requirementSchema, roleSchema, roleUpdateSchema, skillSchema, skillUpdateSchema, taxonomyAiSuggestSchema, taxonomyIdSchema, taxonomyListQuerySchema, taxonomyProposalReviewSchema, taxonomyProposalSchema, taxonomyRequirementIdsSchema } from './taxonomy.schemas.js';

function parse(schema, value) { const parsed = schema.safeParse(value); if (!parsed.success) throw mapZodError(parsed.error); return parsed.data; }
function mapConflict(error) {
  if (error?.code === 'ER_DUP_ENTRY') throw new AppError({ statusCode: 409, code: 'TAXONOMY_CONFLICT', message: 'A canonical code, alias, or role-skill requirement already exists' });
  if (error?.code === 'ER_NO_REFERENCED_ROW_2') throw new AppError({ statusCode: 422, code: 'INVALID_REFERENCE', message: 'The selected taxonomy reference is unavailable' });
  throw error;
}

const PROPOSAL_LIST = Object.freeze({ search: ['proposed_term'], sorts: { createdAt: 'created_at', term: 'proposed_term' }, filters: { kind: 'proposal_kind' }, defaultSort: 'createdAt', defaultOrder: 'asc', tiebreak: 'id' });

export function createTaxonomyService({ repository, auditWriter, aiUc01Gateway = null } = {}) {
  if (!repository || typeof repository.withPlatformAdmin !== 'function' || typeof auditWriter?.record !== 'function') throw new Error('Taxonomy requires repository and transactional AuditWriter');
  return Object.freeze({
    async publicList() { return repository.withRead((tx) => repository.list(tx, false)); },
    async adminList({ authContext, query = {} } = {}) {
      const { includeDeprecated } = parse(taxonomyListQuerySchema, query);
      return repository.withPlatformAdmin(authContext?.userId, (tx) => repository.list(tx, includeDeprecated === 'true'));
    },
    async createRole({ authContext, payload, requestId } = {}) {
      const value = parse(roleSchema, payload);
      try { return await repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.createRole(tx, value); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_ROLE_CREATED', targetType: 'canonical_role', targetRef: result.id, metadata: { code: result.code, domainTrack: result.domainTrack } }); return result; }); } catch (error) { return mapConflict(error); }
    },
    async createSkill({ authContext, payload, requestId } = {}) {
      const value = parse(skillSchema, payload);
      try { return await repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.createSkill(tx, value); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_SKILL_CREATED', targetType: 'canonical_skill', targetRef: result.id, metadata: { code: result.code } }); return result; }); } catch (error) { return mapConflict(error); }
    },
    async updateRole({ authContext, id, payload, requestId } = {}) {
      const checkedId = parse(taxonomyIdSchema, id); const value = parse(roleUpdateSchema, payload);
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.updateRole(tx, checkedId, value); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_ROLE_UPDATED', targetType: 'canonical_role', targetRef: checkedId, metadata: { domainTrack: result.domainTrack } }); return result; });
    },
    async updateSkill({ authContext, id, payload, requestId } = {}) {
      const checkedId = parse(taxonomyIdSchema, id); const value = parse(skillUpdateSchema, payload);
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.updateSkill(tx, checkedId, value); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_SKILL_UPDATED', targetType: 'canonical_skill', targetRef: checkedId, metadata: { category: result.category } }); return result; });
    },
    async addAlias({ authContext, payload, requestId } = {}) {
      const value = parse(aliasSchema, payload);
      try { return await repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.addAlias(tx, actorId, value); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_ALIAS_CREATED', targetType: 'skill_alias', targetRef: result.id, metadata: { canonicalSkillId: result.canonicalSkillId } }); return result; }); } catch (error) { return mapConflict(error); }
    },
    async addRequirement({ authContext, payload, requestId } = {}) {
      const value = parse(requirementSchema, payload);
      try { return await repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.addRequirement(tx, value); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_REQUIREMENT_CREATED', targetType: 'role_skill_requirement', targetRef: `${result.canonicalRoleId}:${result.canonicalSkillId}`, metadata: { importanceTier: result.importanceTier } }); return result; }); } catch (error) { return mapConflict(error); }
    },
    async removeAlias({ authContext, aliasId, requestId } = {}) {
      const id = parse(taxonomyIdSchema, aliasId);
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.removeAlias(tx, id); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_ALIAS_DELETED', targetType: 'skill_alias', targetRef: id }); return result; });
    },
    async removeRequirement({ authContext, payload, requestId } = {}) {
      const { canonicalRoleId, canonicalSkillId } = parse(taxonomyRequirementIdsSchema, payload);
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.removeRequirement(tx, canonicalRoleId, canonicalSkillId); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_REQUIREMENT_DELETED', targetType: 'role_skill_requirement', targetRef: `${canonicalRoleId}:${canonicalSkillId}` }); return result; });
    },
    async createProposal({ authContext, payload, requestId } = {}) {
      const value = parse(taxonomyProposalSchema, payload);
      try { return await repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const proposal = await repository.createProposal(tx, actorId, value); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_PROPOSAL_CREATED', targetType: 'taxonomy_proposal', targetRef: proposal.id, metadata: { proposalKind: proposal.proposalKind } }); return proposal; }); } catch (error) { return mapConflict(error); }
    },
    async pendingProposals({ authContext, query = {} } = {}) {
      const list = parseListQuery(query, PROPOSAL_LIST);
      return repository.withPlatformAdmin(authContext?.userId, (tx) => (list ? repository.pendingProposals(tx, list) : repository.pendingProposals(tx)));
    },
    async reviewProposal({ authContext, proposalId, payload, requestId } = {}) {
      const id = parse(taxonomyIdSchema, proposalId); const decision = parse(taxonomyProposalReviewSchema, payload);
      try { return await repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.reviewProposal(tx, actorId, id, decision); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: decision.decision === 'approve' ? 'TAXONOMY_PROPOSAL_APPROVED' : 'TAXONOMY_PROPOSAL_REJECTED', targetType: 'taxonomy_proposal', targetRef: id, metadata: { proposalKind: result.proposalKind, decision: decision.decision } }); return result; }); } catch (error) { return mapConflict(error); }
    },
    async suggestTaxonomyProposals({ authContext, requestId, payload, signal } = {}) {
      const value = parse(taxonomyAiSuggestSchema, payload);
      if (!aiUc01Gateway || typeof aiUc01Gateway.suggest !== 'function') {
        await repository.withPlatformAdmin(authContext?.userId, async () => true);
        return Object.freeze({
          status: 'MANUAL_REVIEW_REQUIRED',
          reason: 'GATEWAY_NOT_CONFIGURED',
          terms: Object.freeze([...value.terms]),
          suggestions: Object.freeze([]),
        });
      }
      return aiUc01Gateway.suggest({
        actorUserId: authContext?.userId,
        requestId,
        terms: value.terms,
        signal,
      });
    },
    async deprecate({ authContext, kind, id, replacementId = null, requestId } = {}) {
      if (!['role', 'skill'].includes(kind)) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Taxonomy kind is invalid' });
      const checkedId = parse(taxonomyIdSchema, id); const replacement = replacementId == null ? null : parse(taxonomyIdSchema, replacementId);
      if (replacement === checkedId) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Replacement must be a different canonical term' });
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.deprecate(tx, kind, checkedId, replacement); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: `TAXONOMY_${kind.toUpperCase()}_DEPRECATED`, targetType: kind === 'role' ? 'canonical_role' : 'canonical_skill', targetRef: checkedId, metadata: { replacementId: replacement } }); return result; });
    },
  });
}
