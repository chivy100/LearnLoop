import { runListQuery, withPagination } from '../../shared/list-query.js';
import { AppError } from '../../shared/errors/app-error.js';

const requireTx = (tx) => {
  if (!tx || typeof tx.execute !== 'function') throw new TypeError('Watchlist repository requires an active transaction');
};
const dto = (row) => row && Object.freeze({ id: String(row.id), name: row.name, createdAt: row.created_at, updatedAt: row.updated_at });
const itemDto = (row) => Object.freeze({
  id: String(row.id),
  canonicalRoleId: row.canonical_role_id == null ? null : String(row.canonical_role_id),
  canonicalSkillId: row.canonical_skill_id == null ? null : String(row.canonical_skill_id),
  jobPostingId: row.job_posting_id == null ? null : String(row.job_posting_id),
  createdAt: row.created_at,
});

export function createWatchlistsRepository({ dbGateway } = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') throw new Error('Watchlists require a transaction-capable DbGateway');
  return Object.freeze({
    withTransaction: (callback) => dbGateway.withTransaction(callback),
    async list(tx, ownerId, { after = null, limit = 20 }) {
      requireTx(tx);
      const clauses = ['owner_user_id = ?'];
      const params = [ownerId];
      if (after) { clauses.push('id < ?'); params.push(after); }
      const [rows] = await tx.execute(`SELECT id, name, created_at, updated_at FROM watchlists WHERE ${clauses.join(' AND ')} ORDER BY id DESC LIMIT ?`, [...params, limit]);
      return rows.map(dto);
    },
    async search(tx, ownerId, list) {
      requireTx(tx);
      const found = await runListQuery(tx, 'SELECT id, name, created_at, updated_at FROM watchlists WHERE owner_user_id = ?', [ownerId], list);
      return withPagination(found.rows.map(dto), found.pagination);
    },
    async findOwned(tx, ownerId, watchlistId, { forUpdate = false } = {}) {
      requireTx(tx);
      const [rows] = await tx.execute(`SELECT id, name, created_at, updated_at FROM watchlists WHERE id = ? AND owner_user_id = ? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`, [watchlistId, ownerId]);
      return dto(rows[0] ?? null);
    },
    async items(tx, watchlistId) {
      requireTx(tx);
      const [rows] = await tx.execute('SELECT id, canonical_role_id, canonical_skill_id, job_posting_id, created_at FROM watchlist_items WHERE watchlist_id = ? ORDER BY id ASC', [watchlistId]);
      return rows.map(itemDto);
    },
    async create(tx, ownerId, name) {
      requireTx(tx);
      const [result] = await tx.execute('INSERT INTO watchlists (owner_user_id, name) VALUES (?, ?)', [ownerId, name]);
      if (result?.affectedRows !== 1) throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Watchlist could not be created' });
      const [rows] = await tx.execute('SELECT id, name, created_at, updated_at FROM watchlists WHERE id = LAST_INSERT_ID() AND owner_user_id = ? LIMIT 1', [ownerId]);
      return dto(rows[0]);
    },
    async rename(tx, watchlistId, name) {
      requireTx(tx);
      await tx.execute('UPDATE watchlists SET name = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [name, watchlistId]);
    },
    async delete(tx, watchlistId) {
      requireTx(tx);
      await tx.execute('DELETE FROM watchlists WHERE id = ?', [watchlistId]);
    },
    async addItem(tx, watchlistId, item) {
      requireTx(tx);
      let available;
      if (item.canonicalRoleId != null) {
        const [rows] = await tx.execute("SELECT id FROM canonical_roles WHERE id = ? AND status = 'active' LIMIT 1", [item.canonicalRoleId]);
        available = rows[0];
      } else if (item.canonicalSkillId != null) {
        const [rows] = await tx.execute("SELECT id FROM canonical_skills WHERE id = ? AND status = 'active' LIMIT 1", [item.canonicalSkillId]);
        available = rows[0];
      } else {
        const [rows] = await tx.execute("SELECT j.id FROM job_postings j JOIN data_sources s ON s.id = j.data_source_id WHERE j.id = ? AND j.is_active = 1 AND s.status = 'verified_active' LIMIT 1", [item.jobPostingId]);
        available = rows[0];
      }
      if (!available) throw new AppError({ statusCode: 422, code: 'INVALID_REFERENCE', message: 'The selected market item is unavailable' });
      const [result] = await tx.execute('INSERT INTO watchlist_items (watchlist_id, canonical_role_id, canonical_skill_id, job_posting_id) VALUES (?, ?, ?, ?)', [watchlistId, item.canonicalRoleId ?? null, item.canonicalSkillId ?? null, item.jobPostingId ?? null]);
      if (result?.affectedRows !== 1) throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Watchlist item could not be created' });
      const [rows] = await tx.execute('SELECT id, canonical_role_id, canonical_skill_id, job_posting_id, created_at FROM watchlist_items WHERE id = LAST_INSERT_ID() AND watchlist_id = ? LIMIT 1', [watchlistId]);
      return itemDto(rows[0]);
    },
    async removeItem(tx, watchlistId, itemId) {
      requireTx(tx);
      const [result] = await tx.execute('DELETE FROM watchlist_items WHERE id = ? AND watchlist_id = ?', [itemId, watchlistId]);
      return result?.affectedRows === 1;
    },
  });
}
