import { parseListQuery } from '../../shared/list-query.js';
import { AppError, mapZodError } from '../../shared/errors/app-error.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';
import { aliasSchema, skillSchema, taxonomyAiSuggestSchema, taxonomyIdSchema, taxonomyListQuerySchema, taxonomyProposalReviewSchema, taxonomyProposalSchema, taxonomyProposalViewSchema } from './taxonomy.schemas.js';
import { planProposal, subjectKey } from './taxonomy.rules.js';

function parse(schema, value) { const parsed = schema.safeParse(value); if (!parsed.success) throw mapZodError(parsed.error); return parsed.data; }
function mapConflict(error) {
  if (error?.code === 'ER_DUP_ENTRY') throw new AppError({ statusCode: 409, code: 'TAXONOMY_CONFLICT', message: 'A canonical code, alias, or role-skill requirement already exists' });
  if (error?.code === 'ER_NO_REFERENCED_ROW_2') throw new AppError({ statusCode: 422, code: 'INVALID_REFERENCE', message: 'The selected taxonomy reference is unavailable' });
  throw error;
}
const notPending = () => new AppError({ statusCode: 409, code: 'TAXONOMY_PROPOSAL_ALREADY_REVIEWED', message: 'This taxonomy proposal is no longer pending' });
const notFound = () => new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Taxonomy proposal was not found' });

const PROPOSAL_LIST = Object.freeze({ search: ['proposed_term'], sorts: { createdAt: 'created_at', term: 'proposed_term' }, filters: { kind: 'proposal_kind' }, defaultSort: 'createdAt', defaultOrder: 'asc', tiebreak: 'id' });

/** The request a stored proposal came from, so that approval checks it against the catalogue as it is now. */
function requestOf(proposal, decision) {
  const { proposalKind, change = {} } = proposal;
  const role = { targetRoleId: proposal.targetRoleId };
  const skill = { targetSkillId: proposal.targetSkillId };
  switch (proposalKind) {
    case 'new_skill': return { proposalKind, proposedTerm: proposal.proposedTerm, code: change.code ?? undefined, category: decision.category || change.category || null };
    case 'new_role': return { proposalKind, proposedTerm: proposal.proposedTerm, code: change.code ?? undefined, domainTrack: decision.domainTrack ?? change.domainTrack ?? undefined };
    case 'alias_to_skill': return { proposalKind, proposedTerm: proposal.proposedTerm, ...skill };
    case 'edit_role': return { proposalKind, ...role, name: change.name, domainTrack: change.domainTrack };
    case 'edit_skill': return { proposalKind, ...skill, name: change.name, category: change.category };
    case 'retire_role': return { proposalKind, ...role, replacementId: change.replacementId };
    case 'retire_skill': return { proposalKind, ...skill, replacementId: change.replacementId };
    case 'restore_role': return { proposalKind, ...role };
    case 'restore_skill': return { proposalKind, ...skill };
    case 'remove_alias': return { proposalKind, aliasId: change.aliasId };
    case 'add_requirement': return { proposalKind, ...role, ...skill, importanceTier: change.importanceTier, weightPct: change.weightPct };
    default: return { proposalKind, ...role, ...skill };
  }
}

/** Writes one approved change and says which audit event and entry it was. */
async function applyChange(repository, tx, actorId, proposal, plan, request) {
  const { change } = plan;
  const done = (actionCode, targetType, targetRef, targetRoleId = plan.targetRoleId, targetSkillId = plan.targetSkillId) => ({ actionCode, targetType, targetRef: String(targetRef), targetRoleId, targetSkillId });
  switch (proposal.proposalKind) {
    case 'new_skill': {
      const skill = await repository.createSkill(tx, { code: change.code, name: request.proposedTerm, category: change.category });
      return done('TAXONOMY_SKILL_CREATED', 'canonical_skill', skill.id, null, skill.id);
    }
    case 'new_role': {
      if (!change.domainTrack) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'A V1 IT domain track is required to approve a role proposal' });
      const role = await repository.createRole(tx, { code: change.code, name: request.proposedTerm, domainTrack: change.domainTrack });
      return done('TAXONOMY_ROLE_CREATED', 'canonical_role', role.id, role.id, null);
    }
    case 'alias_to_skill': {
      const alias = await repository.addAlias(tx, actorId, { canonicalSkillId: plan.targetSkillId, alias: request.proposedTerm });
      return done('TAXONOMY_ALIAS_CREATED', 'skill_alias', alias.id);
    }
    case 'edit_role':
      await repository.updateRole(tx, plan.targetRoleId, { name: change.name, domainTrack: change.domainTrack });
      return done('TAXONOMY_ROLE_UPDATED', 'canonical_role', plan.targetRoleId);
    case 'edit_skill':
      await repository.updateSkill(tx, plan.targetSkillId, { name: change.name, category: change.category });
      return done('TAXONOMY_SKILL_UPDATED', 'canonical_skill', plan.targetSkillId);
    case 'retire_role':
    case 'retire_skill': {
      const kind = proposal.proposalKind === 'retire_role' ? 'role' : 'skill';
      const id = kind === 'role' ? plan.targetRoleId : plan.targetSkillId;
      await repository.deprecate(tx, kind, id, change.replacementId);
      return done(`TAXONOMY_${kind.toUpperCase()}_DEPRECATED`, `canonical_${kind}`, id);
    }
    case 'restore_role':
    case 'restore_skill': {
      const kind = proposal.proposalKind === 'restore_role' ? 'role' : 'skill';
      const id = kind === 'role' ? plan.targetRoleId : plan.targetSkillId;
      await repository.restore(tx, kind, id);
      return done(`TAXONOMY_${kind.toUpperCase()}_RESTORED`, `canonical_${kind}`, id);
    }
    case 'remove_alias':
      await repository.removeAlias(tx, change.aliasId);
      return done('TAXONOMY_ALIAS_DELETED', 'skill_alias', change.aliasId);
    case 'add_requirement':
      await repository.addRequirement(tx, { canonicalRoleId: plan.targetRoleId, canonicalSkillId: plan.targetSkillId, importanceTier: change.importanceTier, weightPct: change.weightPct });
      return done('TAXONOMY_REQUIREMENT_CREATED', 'role_skill_requirement', `${plan.targetRoleId}:${plan.targetSkillId}`);
    default:
      await repository.removeRequirement(tx, plan.targetRoleId, plan.targetSkillId);
      return done('TAXONOMY_REQUIREMENT_DELETED', 'role_skill_requirement', `${plan.targetRoleId}:${plan.targetSkillId}`);
  }
}

export function createTaxonomyService({ repository, auditWriter, aiUc01Gateway = null, notifier = createNotificationWriter() } = {}) {
  if (!repository || typeof repository.withPlatformAdmin !== 'function' || typeof auditWriter?.record !== 'function') throw new Error('Taxonomy requires repository and transactional AuditWriter');
  const view = (proposal, actorId) => {
    const { proposedByUserId, ...rest } = proposal;
    return Object.freeze({ ...rest, isOwn: proposedByUserId === String(actorId) });
  };
  return Object.freeze({
    async publicList() { return repository.withRead((tx) => repository.list(tx, false)); },
    async adminList({ authContext, query = {} } = {}) {
      const { includeDeprecated } = parse(taxonomyListQuerySchema, query);
      return repository.withPlatformAdmin(authContext?.userId, (tx) => repository.list(tx, includeDeprecated === 'true'), { retrySafe: true });
    },
    // The two writes below serve the reference-list command only; no web route reaches them.
    async createSkill({ authContext, payload, requestId } = {}) {
      const value = parse(skillSchema, payload);
      try { return await repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.createSkill(tx, value); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_SKILL_CREATED', targetType: 'canonical_skill', targetRef: result.id, metadata: { code: result.code } }); return result; }); } catch (error) { return mapConflict(error); }
    },
    async addAlias({ authContext, payload, requestId } = {}) {
      const value = parse(aliasSchema, payload);
      try { return await repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => { const result = await repository.addAlias(tx, actorId, value); await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_ALIAS_CREATED', targetType: 'skill_alias', targetRef: result.id, metadata: { canonicalSkillId: result.canonicalSkillId } }); return result; }); } catch (error) { return mapConflict(error); }
    },
    async createProposal({ authContext, payload, requestId } = {}) {
      const value = parse(taxonomyProposalSchema, payload);
      try {
        return await repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => {
          const pending = await repository.lockPendingProposals(tx);
          const plan = planProposal(await repository.list(tx, true), value);
          // Only what was typed is kept for a new entry; its code and track are settled at approval.
          const change = ['new_skill', 'new_role'].includes(value.proposalKind)
            ? { ...plan.change, code: value.code ?? null } : plan.change;
          const subject = subjectKey({ proposalKind: value.proposalKind, ...plan, change });
          if (pending.some((item) => subjectKey(item) === subject)) {
            throw new AppError({ statusCode: 409, code: 'TAXONOMY_PROPOSAL_PENDING', message: 'A pending proposal already covers this' });
          }
          const proposal = await repository.insertProposal(tx, actorId, { proposalKind: value.proposalKind, ...plan, change });
          await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_PROPOSAL_CREATED', targetType: 'taxonomy_proposal', targetRef: proposal.id, metadata: { proposalKind: proposal.proposalKind } });
          await notifier.notify(tx, { event: 'TAXONOMY_PROPOSAL_WAITING', to: await repository.platformAdminIds(tx), actorUserId: actorId });
          return view(proposal, actorId);
        });
      } catch (error) { return mapConflict(error); }
    },
    async listProposals({ authContext, query = {} } = {}) {
      const { view: wanted, ...rest } = query;
      const chosen = parse(taxonomyProposalViewSchema, wanted);
      const list = parseListQuery(rest, PROPOSAL_LIST);
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => {
        const items = await repository.listProposals(tx, chosen, list);
        const shown = items.map((item) => view(item, actorId));
        if (items.listPagination) Object.defineProperty(shown, 'listPagination', { value: items.listPagination });
        return shown;
      });
    },
    async reviewProposal({ authContext, proposalId, payload, requestId } = {}) {
      const id = parse(taxonomyIdSchema, proposalId); const decision = parse(taxonomyProposalReviewSchema, payload);
      try {
        return await repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => {
          const proposal = await repository.findProposal(tx, id, { forUpdate: true });
          if (!proposal) throw notFound();
          if (proposal.status !== 'pending_human_review') throw notPending();
          if (proposal.proposedByUserId === String(actorId)) throw new AppError({ statusCode: 403, code: 'RECUSAL_REQUIRED', message: 'You cannot review or approve a taxonomy proposal that you created' });
          const approved = decision.decision === 'approve';
          const status = approved ? 'approved' : 'rejected';
          let applied = { targetRoleId: proposal.targetRoleId, targetSkillId: proposal.targetSkillId };
          if (approved) {
            const request = requestOf(proposal, decision);
            const plan = planProposal(await repository.list(tx, true), request);
            applied = await applyChange(repository, tx, actorId, proposal, plan, request);
          }
          await repository.closeProposal(tx, id, { status, reviewerId: actorId, reviewNote: decision.reviewNote || null, targetRoleId: applied.targetRoleId, targetSkillId: applied.targetSkillId });
          await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: approved ? 'TAXONOMY_PROPOSAL_APPROVED' : 'TAXONOMY_PROPOSAL_REJECTED', targetType: 'taxonomy_proposal', targetRef: id, metadata: { proposalKind: proposal.proposalKind, decision: decision.decision } });
          if (approved) await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: applied.actionCode, targetType: applied.targetType, targetRef: applied.targetRef, metadata: { proposalId: id } });
          if (proposal.proposedByUserId) await notifier.notify(tx, { event: 'TAXONOMY_PROPOSAL_DECIDED', to: proposal.proposedByUserId, actorUserId: actorId, subjectRef: id, params: { status, term: proposal.proposedTerm } });
          return { id, proposalKind: proposal.proposalKind, status, targetSkillId: applied.targetSkillId, targetRoleId: applied.targetRoleId };
        });
      } catch (error) { return mapConflict(error); }
    },
    async withdrawProposal({ authContext, proposalId, requestId } = {}) {
      const id = parse(taxonomyIdSchema, proposalId);
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorId) => {
        const proposal = await repository.findProposal(tx, id, { forUpdate: true });
        if (!proposal) throw notFound();
        if (proposal.status !== 'pending_human_review') throw notPending();
        if (proposal.proposedByUserId !== String(actorId)) throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Only the person who sent a proposal can withdraw it' });
        await repository.closeProposal(tx, id, { status: 'withdrawn', targetRoleId: proposal.targetRoleId, targetSkillId: proposal.targetSkillId });
        await auditWriter.record({ tx, requestId, actorUserId: actorId, actionCode: 'TAXONOMY_PROPOSAL_WITHDRAWN', targetType: 'taxonomy_proposal', targetRef: id, metadata: { proposalKind: proposal.proposalKind } });
        return { id, status: 'withdrawn' };
      });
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
  });
}
