import { parseListQuery, runListQuery, withPagination } from '../../shared/list-query.js';
import { AppError, mapZodError } from '../../shared/errors/app-error.js';
import { watchlistCreateSchema, watchlistIdSchema, watchlistItemSchema, watchlistListQuerySchema, watchlistUpdateSchema } from './watchlists.schemas.js';

function parse(schema, value) { const result = schema.safeParse(value); if (!result.success) throw mapZodError(result.error); return result.data; }
function actorId(context) {
  if (context?.userId == null) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
  return String(context.userId);
}
function missing() { return new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Watchlist was not found' }); }
function conflict() { return new AppError({ statusCode: 409, code: 'WATCHLIST_ITEM_EXISTS', message: 'This item is already in the watchlist' }); }
function nameTaken() { return new AppError({ statusCode: 409, code: 'DUPLICATE_WATCHLIST_NAME', message: 'You already have a watchlist with this name' }); }
function mapWriteError(error, duplicate = conflict) {
  if (error?.code === 'ER_DUP_ENTRY') throw duplicate();
  if (error?.code === 'ER_NO_REFERENCED_ROW_2') throw new AppError({ statusCode: 422, code: 'INVALID_REFERENCE', message: 'The selected market item is unavailable' });
  throw error;
}

const WATCHLIST_LIST = Object.freeze({ search: ['name'], sorts: { createdAt: 'created_at', name: 'name' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });

export function createWatchlistsService({ repository } = {}) {
  if (!repository || typeof repository.withTransaction !== 'function') throw new Error('Watchlists service requires a repository');
  return Object.freeze({
    async list({ authContext, query = {} } = {}) {
      const ownerId = actorId(authContext);
      const { q, sortBy, sortOrder, offset, ...rest } = query;
      const list = parseListQuery({ q, sortBy, sortOrder, offset, ...(q || sortBy || sortOrder ? { limit: rest.limit } : {}) }, WATCHLIST_LIST);
      if (list) return repository.withTransaction((tx) => repository.search(tx, ownerId, list));
      const input = parse(watchlistListQuerySchema, rest);
      return repository.withTransaction(async (tx) => repository.list(tx, ownerId, input));
    },
    async create({ authContext, payload } = {}) {
      const ownerId = actorId(authContext); const { name } = parse(watchlistCreateSchema, payload);
      try { return await repository.withTransaction((tx) => repository.create(tx, ownerId, name)); } catch (error) { return mapWriteError(error, nameTaken); }
    },
    async get({ authContext, watchlistId } = {}) {
      const ownerId = actorId(authContext); const id = parse(watchlistIdSchema, watchlistId);
      return repository.withTransaction(async (tx) => { const watchlist = await repository.findOwned(tx, ownerId, id); if (!watchlist) throw missing(); return { ...watchlist, items: await repository.items(tx, id) }; });
    },
    async update({ authContext, watchlistId, payload } = {}) {
      const ownerId = actorId(authContext); const id = parse(watchlistIdSchema, watchlistId); const { name } = parse(watchlistUpdateSchema, payload);
      try { return await repository.withTransaction(async (tx) => { if (!await repository.findOwned(tx, ownerId, id, { forUpdate: true })) throw missing(); await repository.rename(tx, id, name); return repository.findOwned(tx, ownerId, id); }); } catch (error) { return mapWriteError(error, nameTaken); }
    },
    async delete({ authContext, watchlistId } = {}) {
      const ownerId = actorId(authContext); const id = parse(watchlistIdSchema, watchlistId);
      return repository.withTransaction(async (tx) => { if (!await repository.findOwned(tx, ownerId, id, { forUpdate: true })) throw missing(); await repository.delete(tx, id); return { id, deleted: true }; });
    },
    async addItem({ authContext, watchlistId, payload } = {}) {
      const ownerId = actorId(authContext); const id = parse(watchlistIdSchema, watchlistId); const item = parse(watchlistItemSchema, payload);
      try { return await repository.withTransaction(async (tx) => { if (!await repository.findOwned(tx, ownerId, id, { forUpdate: true })) throw missing(); return repository.addItem(tx, id, item); }); } catch (error) { return mapWriteError(error); }
    },
    async removeItem({ authContext, watchlistId, itemId } = {}) {
      const ownerId = actorId(authContext); const id = parse(watchlistIdSchema, watchlistId); const item = parse(watchlistIdSchema, itemId);
      return repository.withTransaction(async (tx) => { if (!await repository.findOwned(tx, ownerId, id, { forUpdate: true })) throw missing(); if (!await repository.removeItem(tx, id, item)) throw missing(); return { id: item, deleted: true }; });
    },
  });
}
