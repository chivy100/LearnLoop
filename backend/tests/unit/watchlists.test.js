import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createWatchlistsRepository } from '../../src/modules/market/watchlists.repository.js';
import { createWatchlistsService } from '../../src/modules/market/watchlists.service.js';

function setup() {
  const calls = [];
  const repository = {
    async withTransaction(callback) { return callback({ tx: true }); },
    async list(tx, ownerId, input) { calls.push(['list', tx, ownerId, input]); return []; },
    async findOwned(tx, ownerId, id, options) { calls.push(['find', tx, ownerId, id, options]); return ownerId === 'owner-a' ? { id, name: 'Roles' } : null; },
    async items(tx, id) { calls.push(['items', tx, id]); return []; },
    async create(tx, ownerId, name) { calls.push(['create', tx, ownerId, name]); return { id: '5', name }; },
    async rename(tx, id, name) { calls.push(['rename', tx, id, name]); },
    async delete(tx, id) { calls.push(['delete', tx, id]); },
    async addItem(tx, id, item) { calls.push(['addItem', tx, id, item]); return { id: '8', ...item }; },
    async removeItem(tx, id, itemId) { calls.push(['removeItem', tx, id, itemId]); return true; },
  };
  return { service: createWatchlistsService({ repository }), calls };
}

test('watchlist operations bind every query to authenticated owner and reject an IDOR', async () => {
  const { service, calls } = setup();
  const result = await service.get({ authContext: { userId: 'owner-a' }, watchlistId: '7' });
  assert.deepEqual(result, { id: '7', name: 'Roles', items: [] });
  assert.deepEqual(calls[0].slice(0, 4), ['find', { tx: true }, 'owner-a', '7']);
  await assert.rejects(service.get({ authContext: { userId: 'owner-b' }, watchlistId: '7' }), (error) => error instanceof AppError && error.statusCode === 404);
  assert.equal(calls.at(-1)[2], 'owner-b');
});

test('watchlist create and item operations validate strict owner payloads', async () => {
  const { service, calls } = setup();
  assert.deepEqual(await service.create({ authContext: { userId: 'owner-a' }, payload: { name: '  Cloud roles  ' } }), { id: '5', name: 'Cloud roles' });
  await service.addItem({ authContext: { userId: 'owner-a' }, watchlistId: '5', payload: { canonicalRoleId: '9' } });
  assert.deepEqual(calls.find((call) => call[0] === 'addItem').at(-1), { canonicalRoleId: '9' });
  await assert.rejects(service.addItem({ authContext: { userId: 'owner-a' }, watchlistId: '5', payload: { canonicalRoleId: '9', jobPostingId: '2', ownerUserId: 'owner-b' } }), (error) => error instanceof AppError && error.statusCode === 422);
});

test('unauthenticated watchlist access fails closed', async () => {
  const { service } = setup();
  await assert.rejects(service.list(), (error) => error instanceof AppError && error.statusCode === 401);
});

test('duplicate item and invalid references map to canonical client errors', async () => {
  const { service } = setup();
  const duplicate = { code: 'ER_DUP_ENTRY' };
  const repository = { withTransaction: async (fn) => fn({}), findOwned: async () => ({ id: '1' }), addItem: async () => { throw duplicate; } };
  const failing = createWatchlistsService({ repository });
  await assert.rejects(failing.addItem({ authContext: { userId: 'a' }, watchlistId: '1', payload: { canonicalSkillId: '2' } }), (error) => error instanceof AppError && error.statusCode === 409 && error.code === 'WATCHLIST_ITEM_EXISTS');
});

test('watchlist repository checks that the selected taxonomy/job target is currently public before insert', async () => {
  const statements = [];
  let selectCount = 0;
  const tx = { async execute(sql) { statements.push(sql); if (sql.startsWith('SELECT')) { selectCount += 1; return selectCount === 1 ? [[{ id: '9' }], []] : [[{ id: 4, canonical_role_id: 9, canonical_skill_id: null, job_posting_id: null, created_at: '2026-12-21 00:00:00.000' }], []]; } return [{ affectedRows: 1, insertId: 4 }, []]; } };
  const repository = createWatchlistsRepository({ dbGateway: { withTransaction: (callback) => callback(tx) } });
  await repository.addItem(tx, '5', { canonicalRoleId: '9' });
  assert.match(statements[0], /canonical_roles WHERE id = \? AND status = 'active'/u);
  assert.match(statements[1], /INSERT INTO watchlist_items/u);
});
