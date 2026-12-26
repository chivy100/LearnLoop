import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createTaxonomyService } from '../../src/modules/market/taxonomy.service.js';

function setup() {
  const calls = [];
  const tx = { marker: 'same-transaction' };
  const repository = {
    async withRead(callback) { return callback(tx); },
    async withPlatformAdmin(actor, callback) { calls.push(['admin', actor]); if (actor !== 'admin') throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Platform Admin access is required' }); return callback(tx, actor); },
    async list(_tx, includeDeprecated) { calls.push(['list', _tx, includeDeprecated]); return { roles: [], skills: [], aliases: [], requirements: [] }; },
    async createRole(_tx, value) { calls.push(['role', _tx, value]); return { id: '11', ...value }; },
    async createSkill(_tx, value) { calls.push(['skill', _tx, value]); return { id: '12', ...value }; },
    async addAlias(_tx, actor, value) { calls.push(['alias', _tx, actor, value]); return { id: '13', canonicalSkillId: value.canonicalSkillId }; },
    async addRequirement(_tx, value) { calls.push(['requirement', _tx, value]); return value; },
    async deprecate(_tx, kind, id, replacement) { calls.push(['deprecate', _tx, kind, id, replacement]); return { id, status: 'deprecated' }; },
    async createProposal(_tx, actor, value) { calls.push(['proposal-create', _tx, actor, value]); return { id: '21', proposalKind: value.proposalKind }; },
    async pendingProposals(_tx) { calls.push(['proposal-list', _tx]); return [{ id: '21', proposalKind: 'new_role', status: 'pending_human_review' }]; },
    async reviewProposal(_tx, actor, id, decision) { calls.push(['proposal-review', _tx, actor, id, decision]); return { id, proposalKind: 'new_role', status: decision.decision === 'approve' ? 'approved' : 'rejected' }; },
  };
  const audit = { async record(input) { calls.push(['audit', input.tx, input.actionCode, input.actorUserId]); } };
  return { service: createTaxonomyService({ repository, auditWriter: audit }), calls };
}

test('public taxonomy list is read-only and omits deprecated terms by default', async () => {
  const { service, calls } = setup();
  await service.publicList();
  assert.deepEqual(calls[0], ['list', { marker: 'same-transaction' }, false]);
});

test('Platform Admin taxonomy writes audit on the same transaction', async () => {
  const { service, calls } = setup();
  await service.createRole({ authContext: { userId: 'admin' }, payload: { code: 'cloud.engineer', name: 'Cloud Engineer', domainTrack: 'cloud_infrastructure' } });
  const writeIndex = calls.findIndex((call) => call[0] === 'role');
  const auditIndex = calls.findIndex((call) => call[0] === 'audit');
  assert.ok(writeIndex >= 0 && auditIndex > writeIndex);
  assert.equal(calls[writeIndex][1], calls[auditIndex][1]);
  assert.equal(calls[auditIndex][2], 'TAXONOMY_ROLE_CREATED');
});

test('taxonomy writes reject unapproved conditional tracks and unknown payload fields', async () => {
  const { service } = setup();
  await assert.rejects(service.createRole({ authContext: { userId: 'admin' }, payload: { code: 'security', name: 'Security', domainTrack: 'cybersecurity_conditional' } }), (error) => error instanceof AppError && error.statusCode === 422);
  await assert.rejects(service.createSkill({ authContext: { userId: 'admin' }, payload: { code: 'linux', name: 'Linux', status: 'approved' } }), (error) => error instanceof AppError && error.statusCode === 422);
});

test('taxonomy write requires server-side Platform Admin authorization', async () => {
  const { service } = setup();
  await assert.rejects(service.createSkill({ authContext: { userId: 'learner' }, payload: { code: 'linux', name: 'Linux' } }), (error) => error instanceof AppError && error.statusCode === 403);
});

test('alias and requirement records have strict target and bounded weight', async () => {
  const { service } = setup();
  await service.addAlias({ authContext: { userId: 'admin' }, payload: { canonicalSkillId: '12', alias: '  JS  ' } });
  await service.addRequirement({ authContext: { userId: 'admin' }, payload: { canonicalRoleId: '11', canonicalSkillId: '12', importanceTier: 'core_required', weightPct: 65 } });
  await assert.rejects(service.addRequirement({ authContext: { userId: 'admin' }, payload: { canonicalRoleId: '11', canonicalSkillId: '12', weightPct: 101 } }), (error) => error instanceof AppError && error.statusCode === 422);
});

test('taxonomy proposals require a Platform Admin review and approval metadata is audited in the transaction', async () => {
  const { service, calls } = setup();
  await service.createProposal({ authContext: { userId: 'admin' }, payload: { proposalKind: 'new_role', proposedTerm: 'Backend Developer' } });
  assert.equal((await service.pendingProposals({ authContext: { userId: 'admin' } }))[0].status, 'pending_human_review');
  await service.reviewProposal({ authContext: { userId: 'admin' }, proposalId: '21', payload: { decision: 'approve', domainTrack: 'software_engineering' } });
  const review = calls.find((call) => call[0] === 'proposal-review');
  const audit = calls.filter((call) => call[0] === 'audit').at(-1);
  assert.equal(review[1], audit[1]);
  assert.equal(review[4].domainTrack, 'software_engineering');
  await assert.rejects(service.reviewProposal({ authContext: { userId: 'learner' }, proposalId: '21', payload: { decision: 'approve' } }), (error) => error instanceof AppError && error.statusCode === 403);
});
