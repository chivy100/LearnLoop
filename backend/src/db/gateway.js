import mysql from 'mysql2/promise';
import { AppError } from '../shared/errors/app-error.js';
import { createMysqlTlsConnectionOptions } from './mysql-tls.js';

/**
 * Encapsulated fail-closed MySQL DB Gateway adhering to DR-1 & Option P-A:
 * - Lazy pool creation (never auto-connects on module import or startup)
 * - Runs SET SESSION time_zone = '+00:00' on every connection checkout before domain queries
 * - Destroys connection on session-init failure or rollback error (never releases tainted sockets)
 * - Forces timezone: 'Z' and dateStrings: ['DATE'] so DATE remains literal 'YYYY-MM-DD'
 */
export class DbGateway {
  #pool = null;
  #closed = false;
  #closePromise = null;
  #poolFactory;
  #poolOptions;
  #mysqlTlsConfig;
  #logger;

  constructor({ config, poolFactory = (opts) => mysql.createPool(opts), logger = null }) {
    if (!config) {
      throw new Error('DbGateway requires validated config');
    }
    this.#poolFactory = poolFactory;
    this.#logger = logger;
    this.#mysqlTlsConfig = {
      networkHost: config.MYSQL_HOST,
      port: config.MYSQL_PORT,
      tlsServerName: config.MYSQL_TLS_SERVER_NAME,
      caPath: config.MYSQL_SSL_CA,
    };
    this.#poolOptions = Object.freeze({
      user: config.MYSQL_USER,
      password: config.MYSQL_PASSWORD,
      database: config.MYSQL_DATABASE,
      connectionLimit: config.MYSQL_CONNECTION_LIMIT ?? 10,
      waitForConnections: true,
      queueLimit: 0,
      timezone: 'Z',
      dateStrings: ['DATE'],
      multipleStatements: false,
    });
  }

  #getPool() {
    if (this.#closed) {
      throw new AppError({
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Database gateway is closed',
      });
    }
    if (!this.#pool) {
      this.#pool = this.#poolFactory({
        ...createMysqlTlsConnectionOptions(this.#mysqlTlsConfig),
        ...this.#poolOptions,
      });
    }
    return this.#pool;
  }

  async #acquireUtcConnection() {
    const pool = this.#getPool();
    let conn;
    try {
      conn = await pool.getConnection();
    } catch (err) {
      try {
        this.#logger?.error('Failed to acquire MySQL pool connection', { incidentCode: 'DB_POOL_ACQUIRE_FAILED' });
      } catch {
        // Logging must not replace the primary database error.
      }
      throw new AppError({
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Database connection unavailable',
        cause: err,
      });
    }

    try {
      await conn.execute("SET SESSION time_zone = '+00:00'");
      return conn;
    } catch (initErr) {
      this.#safeDestroy(conn);
      try {
        this.#logger?.error('Fail-closed UTC session initialization failed; connection destroyed', {
          incidentCode: 'DB_UTC_SESSION_INIT_FAILED',
        });
      } catch {
        // Logging must not replace the primary database error.
      }
      throw new AppError({
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Database UTC session initialization failed',
        cause: initErr,
      });
    }
  }

  #safeDestroy(conn) {
    try {
      if (conn && typeof conn.destroy === 'function') {
        conn.destroy();
      }
    } catch {
      // Suppress destroy error after already logging init/rollback failure
    }
  }

  #safeRelease(conn) {
    try {
      if (conn && typeof conn.release === 'function') {
        conn.release();
      }
    } catch {
      this.#safeDestroy(conn);
    }
  }

  #createQueryFacade(conn) {
    return Object.freeze({
      execute: (sql, params = []) => conn.execute(sql, params),
      query: (sql, params = []) => conn.query(sql, params),
    });
  }

  /**
   * Execute a non-transactional callback using a fail-closed UTC-initialized connection.
   */
  async withConnection(callback) {
    const conn = await this.#acquireUtcConnection();
    try {
      return await callback(this.#createQueryFacade(conn));
    } finally {
      this.#safeRelease(conn);
    }
  }

  /**
   * Execute an atomic single-connection InnoDB transaction with fail-closed rollback handling.
   */
  async withTransaction(callback) {
    const conn = await this.#acquireUtcConnection();
    let destroyed = false;
    try {
      await conn.beginTransaction();
      const result = await callback(this.#createQueryFacade(conn));
      await conn.commit();
      return result;
    } catch (txErr) {
      try {
        await conn.rollback();
      } catch (rollbackErr) {
        destroyed = true;
        this.#safeDestroy(conn);
        try {
          this.#logger?.error('Transaction rollback failed; connection destroyed', {
            incidentCode: 'DB_TX_ROLLBACK_FAILED',
          });
        } catch {
          // Preserve the original transaction error.
        }
      }
      throw txErr;
    } finally {
      if (!destroyed) {
        this.#safeRelease(conn);
      }
    }
  }

  /**
   * Run a transaction while holding a MySQL named lock on the same pinned connection.
   * Named locks are not released by COMMIT/ROLLBACK, so release is explicit and the
   * connection is destroyed whenever lock acquisition/release becomes uncertain.
   */
  async withNamedLockTransaction(lockName, timeoutSeconds, callback) {
    if (typeof lockName !== 'string' || lockName.length < 1 || lockName.length > 64
      || !Number.isInteger(timeoutSeconds) || timeoutSeconds < 0 || timeoutSeconds > 60
      || typeof callback !== 'function') {
      throw new TypeError('withNamedLockTransaction requires a valid lock name, bounded timeout, and callback');
    }

    const conn = await this.#acquireUtcConnection();
    let acquisitionAttempted = false;
    let acquired = false;
    let transactionStarted = false;
    let transactionCommitted = false;
    let destroyed = false;
    let primaryError = null;

    try {
      acquisitionAttempted = true;
      const [lockRows] = await conn.execute('SELECT GET_LOCK(?, ?) AS acquired', [lockName, timeoutSeconds]);
      const acquisition = lockRows?.[0]?.acquired;
      if (acquisition === 0 || acquisition === '0') {
        throw new AppError({
          statusCode: 503,
          code: 'DB_ADVISORY_LOCK_UNAVAILABLE',
          message: 'The requested database operation is already in progress',
        });
      }
      if (acquisition !== 1 && acquisition !== '1') {
        destroyed = true;
        this.#safeDestroy(conn);
        throw new AppError({
          statusCode: 503,
          code: 'DB_ADVISORY_LOCK_UNAVAILABLE',
          message: 'The database could not confirm ownership of the operation lock',
        });
      }
      acquired = true;

      await conn.beginTransaction();
      transactionStarted = true;
      const result = await callback(this.#createQueryFacade(conn));
      await conn.commit();
      transactionStarted = false;
      transactionCommitted = true;
      return result;
    } catch (error) {
      primaryError = error;
      if (transactionStarted) {
        try {
          await conn.rollback();
          transactionStarted = false;
        } catch {
          destroyed = true;
          this.#safeDestroy(conn);
          try {
            this.#logger?.error('Named-lock transaction rollback failed; connection destroyed', {
              incidentCode: 'DB_ADVISORY_LOCK_TX_ROLLBACK_FAILED',
            });
          } catch {
            // Preserve the primary database error.
          }
        }
      } else if (acquisitionAttempted && !acquired && !(error instanceof AppError && error.code === 'DB_ADVISORY_LOCK_UNAVAILABLE')) {
        // A transport/protocol error may have happened after MySQL granted the lock.
        destroyed = true;
        this.#safeDestroy(conn);
      }
      throw error;
    } finally {
      if (acquired && !destroyed) {
        try {
          const [releaseRows] = await conn.execute('SELECT RELEASE_LOCK(?) AS released', [lockName]);
          const release = releaseRows?.[0]?.released;
          if (release !== 1 && release !== '1') {
            throw new Error('Named lock release was not confirmed');
          }
        } catch {
          destroyed = true;
          this.#safeDestroy(conn);
          try {
            this.#logger?.error('Named lock release was not confirmed; connection destroyed', {
              incidentCode: 'DB_ADVISORY_LOCK_RELEASE_UNCONFIRMED',
            });
          } catch {
            // The connection must be destroyed even when logging fails.
          }
          if (!primaryError) {
            throw new AppError({
              statusCode: 503,
              code: 'DB_ADVISORY_LOCK_RELEASE_UNCONFIRMED',
              message: transactionCommitted
                ? 'The database transaction committed but lock release was not confirmed; inspect persisted state before any retry'
                : 'The database did not confirm release of the operation lock',
            });
          }
        }
      }

      if (!destroyed) this.#safeRelease(conn);
    }
  }

  async close() {
    if (this.#closePromise) {
      return this.#closePromise;
    }
    this.#closed = true;
    const pool = this.#pool;
    this.#pool = null;
    if (pool && typeof pool.end === 'function') {
      this.#closePromise = Promise.resolve().then(() => pool.end());
      return this.#closePromise;
    }
    this.#closePromise = Promise.resolve();
    return this.#closePromise;
  }
}

export function createDbGateway(options) {
  return new DbGateway(options);
}
