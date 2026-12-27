import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/shared/errors/app-error.js';
import { codeFromName, nameKey, wordsKey } from '../../src/shared/text-key.js';
import { planProposal, subjectKey } from '../../src/modules/market/taxonomy.rules.js';
import { createTaxonomyService } from '../../src/modules/market/taxonomy.service.js';

const catalog = () => ({
  roles: [{ id: '1', code: 'backend', name: 'Backend Developer', domainTrack: 'software_engineering', status: 'active' }],
  skills: [
    { id: '10', code: 'docker', name: 'Docker', category: 'devops', status: 'active' },
    { id: '11', code: 'lop', name: 'Lớp', category: null, status: 'active' },
    { id: '12', code: 'perl', name: 'Perl', category: null, status: 'deprecated' },
  ],
  aliases: [{ id: '5', canonicalSkillId: '10', alias: 'Moby' }],
  requirements: [{ canonicalRoleId: '1', canonicalSkillId: '10' }],
});
const failsWith = (code, issue) => (error) => error instanceof AppError && error.code === code && (!issue || error.details[0].issue === issue);

test('text matching keeps accents, other alphabets and symbols', () => {
  assert.notEqual(wordsKey('Lớp học'), wordsKey('Lợp học'));
  assert.equal(wordsKey('  Lớp   học! '), wordsKey('lớp học'));
  assert.notEqual(wordsKey('日本語'), wordsKey('中文'));
  assert.equal(wordsKey('Lớp học'.normalize('NFD')), wordsKey('Lớp học'));
  assert.equal(new Set(['C', 'C++', 'C#'].map(nameKey)).size, 3);
  assert.equal(codeFromName('Đám mây'), 'dam-may');
  assert.equal(codeFromName('日本語'), '');
});

test('a proposal that repeats a name, code or alternative name is refused when it is sent', () => {
  const add = (proposedTerm, extra = {}) => planProposal(catalog(), { proposalKind: 'new_skill', proposedTerm, ...extra });
  assert.throws(() => add('docker'), failsWith('TAXONOMY_TERM_EXISTS', 'SKILL'));
  assert.throws(() => add('MOBY'), failsWith('TAXONOMY_TERM_EXISTS', 'ALIAS'));
  assert.throws(() => add('Perl'), failsWith('TAXONOMY_TERM_EXISTS', 'SKILL_RETIRED'));
  assert.throws(() => add('Containers', { code: 'docker' }), failsWith('TAXONOMY_TERM_EXISTS', 'CODE'));
  assert.throws(() => add('日本語'), failsWith('TAXONOMY_CODE_REQUIRED'));
  assert.equal(add('日本語', { code: 'japanese' }).change.code, 'japanese');
  // A different word with the same letters without accents is a new skill with its own code.
  assert.equal(add('Lợp').change.code, 'lop-2');
  assert.throws(() => planProposal(catalog(), { proposalKind: 'add_requirement', targetRoleId: '1', targetSkillId: '10', importanceTier: 'core_required', weightPct: 1 }), failsWith('TAXONOMY_TERM_EXISTS', 'REQUIREMENT'));
  assert.throws(() => planProposal(catalog(), { proposalKind: 'retire_skill', targetSkillId: '10', replacementId: '10' }), failsWith('VALIDATION_ERROR'));
  assert.throws(() => planProposal(catalog(), { proposalKind: 'restore_skill', targetSkillId: '10' }), failsWith('INVALID_REFERENCE'));
  assert.equal(planProposal(catalog(), { proposalKind: 'restore_skill', targetSkillId: '12' }).term, 'Perl');
});

test('two pending proposals collide on the same new name or the same entry', () => {
  const key = (value) => subjectKey({ proposalKind: value.proposalKind, ...planProposal(catalog(), value) });
  assert.equal(key({ proposalKind: 'new_skill', proposedTerm: 'Helm' }), key({ proposalKind: 'alias_to_skill', proposedTerm: 'helm', targetSkillId: '10' }));
  assert.equal(key({ proposalKind: 'retire_skill', targetSkillId: '10' }), key({ proposalKind: 'edit_skill', targetSkillId: '10', name: 'Docker Engine', category: 'devops' }));
  assert.notEqual(key({ proposalKind: 'new_skill', proposedTerm: 'Helm' }), key({ proposalKind: 'new_role', proposedTerm: 'Helm' }));
});

function setup() {
  const calls = [];
  const notices = [];
  const stored = [];
  const tx = { marker: 'same-transaction' };
  const repository = {
    async withRead(callback) { return callback(tx); },
    async withPlatformAdmin(actor, callback) { if (!['maker', 'checker'].includes(actor)) throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Platform Admin access is required' }); return callback(tx, actor); },
    async list(_tx, includeDeprecated) { calls.push(['list', includeDeprecated]); return catalog(); },
    async lockPendingProposals() { return stored.filter((row) => row.status === 'pending_human_review').map((row) => ({ ...row, term: row.proposedTerm })); },
    async insertProposal(_tx, actor, value) { const row = { id: String(stored.length + 1), proposalKind: value.proposalKind, proposedTerm: value.term, targetRoleId: value.targetRoleId, targetSkillId: value.targetSkillId, change: value.change, status: 'pending_human_review', proposedByUserId: actor }; stored.push(row); return row; },
    async findProposal(_tx, id) { return stored.find((row) => row.id === id) ?? null; },
    async listProposals(_tx, view) { return stored.filter((row) => (view === 'pending') === (row.status === 'pending_human_review')); },
    async closeProposal(_tx, id, value) { Object.assign(stored.find((row) => row.id === id), value); },
    async platformAdminIds() { return ['maker', 'checker']; },
    async createSkill(_tx, value) { calls.push(['skill', value]); return { id: '99', ...value }; },
    async removeAlias(_tx, id) { calls.push(['remove-alias', id]); },
  };
  const audit = { async record(input) { assert.equal(input.tx, tx); calls.push(['audit', input.actionCode, input.actorUserId]); } };
  const notifier = { async notify(_tx, notice) { notices.push(notice); } };
  return { service: createTaxonomyService({ repository, auditWriter: audit, notifier }), calls, notices, stored };
}
const by = (userId) => ({ authContext: { userId } });

test('a change reaches the catalogue only when a second Platform Admin approves it', async () => {
  const { service, calls, notices } = setup();
  const sent = await service.createProposal({ ...by('maker'), payload: { proposalKind: 'new_skill', proposedTerm: 'Helm', category: 'devops' } });
  assert.equal(sent.isOwn, true);
  assert.equal(sent.proposedByUserId, undefined);
  assert.equal(calls.some((call) => call[0] === 'skill'), false);
  assert.equal(notices[0].event, 'TAXONOMY_PROPOSAL_WAITING');
  await assert.rejects(service.reviewProposal({ ...by('maker'), proposalId: sent.id, payload: { decision: 'approve' } }), failsWith('RECUSAL_REQUIRED'));
  await assert.rejects(service.createProposal({ ...by('checker'), payload: { proposalKind: 'new_skill', proposedTerm: 'HELM' } }), failsWith('TAXONOMY_PROPOSAL_PENDING'));
  const done = await service.reviewProposal({ ...by('checker'), proposalId: sent.id, payload: { decision: 'approve' } });
  assert.equal(done.status, 'approved');
  assert.deepEqual(calls.find((call) => call[0] === 'skill')[1], { code: 'helm', name: 'Helm', category: 'devops' });
  assert.deepEqual(calls.filter((call) => call[0] === 'audit').map((call) => call[1]), ['TAXONOMY_PROPOSAL_CREATED', 'TAXONOMY_PROPOSAL_APPROVED', 'TAXONOMY_SKILL_CREATED']);
  assert.deepEqual([notices.at(-1).event, notices.at(-1).to, notices.at(-1).params.status], ['TAXONOMY_PROPOSAL_DECIDED', 'maker', 'approved']);
  await assert.rejects(service.reviewProposal({ ...by('checker'), proposalId: sent.id, payload: { decision: 'approve' } }), failsWith('TAXONOMY_PROPOSAL_ALREADY_REVIEWED'));
});

test('rejecting needs a reason, and only the sender can withdraw', async () => {
  const { service, calls } = setup();
  const sent = await service.createProposal({ ...by('maker'), payload: { proposalKind: 'remove_alias', aliasId: '5' } });
  await assert.rejects(service.reviewProposal({ ...by('checker'), proposalId: sent.id, payload: { decision: 'reject' } }), failsWith('VALIDATION_ERROR'));
  await assert.rejects(service.withdrawProposal({ ...by('checker'), proposalId: sent.id }), failsWith('FORBIDDEN'));
  assert.equal((await service.withdrawProposal({ ...by('maker'), proposalId: sent.id })).status, 'withdrawn');
  assert.equal(calls.some((call) => call[0] === 'remove-alias'), false);
  assert.equal((await service.listProposals({ ...by('maker'), query: { view: 'decided' } })).length, 1);
  await assert.rejects(service.listProposals(by('learner')), failsWith('FORBIDDEN'));
});

test('the service exposes no direct way to edit, retire or remove a catalogue entry', () => {
  const { service } = setup();
  for (const name of ['createRole', 'updateRole', 'updateSkill', 'addRequirement', 'removeAlias', 'removeRequirement', 'deprecate']) {
    assert.equal(service[name], undefined, name);
  }
});
