import mysql from 'mysql2/promise';
import { parseEnv } from '../config/env.js';
import { createMysqlTlsConnectionOptions } from '../db/mysql-tls.js';

/**
 * Read-only database connectivity & schema status check.
 * Safe for least-privilege runtime accounts (does not require access to schema_migrations).
 */
async function main() {
  const config = parseEnv(process.env);
  const tlsOptions = createMysqlTlsConnectionOptions({
    networkHost: config.MYSQL_HOST,
    port: config.MYSQL_PORT,
    tlsServerName: config.MYSQL_TLS_SERVER_NAME,
    caPath: config.MYSQL_SSL_CA,
  });

  const conn = await mysql.createConnection({
    ...tlsOptions,
    user: config.MYSQL_USER,
    password: config.MYSQL_PASSWORD,
    database: config.MYSQL_DATABASE,
    connectTimeout: 5000,
    timezone: 'Z',
    dateStrings: ['DATE'],
    multipleStatements: false,
  });

  try {
    await conn.execute("SET SESSION time_zone = '+00:00'");
    const [[meta]] = await conn.execute(
      'SELECT VERSION() AS mysqlVersion, DATABASE() AS databaseName, CURRENT_USER() AS currentUser, UTC_TIMESTAMP(3) AS serverUtcNow',
    );
    const [tables] = await conn.execute('SHOW TABLES');

    const safeTableCounts = {};
    for (const tableName of ['users', 'organizations', 'data_sources', 'canonical_roles', 'canonical_skills', 'job_postings', 'market_reports']) {
      try {
        const [[row]] = await conn.execute(`SELECT COUNT(*) AS cnt FROM \`${tableName}\``);
        safeTableCounts[tableName] = Number(row?.cnt ?? 0);
      } catch (err) {
        if (err?.errno === 1142 || err?.errno === 1146) {
          safeTableCounts[tableName] = null;
        } else {
          throw err;
        }
      }
    }

    let migrationRows = null;
    try {
      const [migs] = await conn.execute(
        'SELECT version, status FROM schema_migrations ORDER BY version ASC',
      );
      migrationRows = migs.map((m) => `${m.version}:${m.status}`);
    } catch (err) {
      // Expected for least-privilege runtime accounts (SELECT denied on schema_migrations).
      if (err?.errno !== 1142 && err?.errno !== 1146) throw err;
    }

    let sourceBreakdown = null;
    try {
      const [rows] = await conn.execute(
        'SELECT source_key, source_kind, status FROM data_sources ORDER BY id ASC',
      );
      sourceBreakdown = rows.map((r) => ({
        sourceKey: r.source_key,
        sourceKind: r.source_kind,
        status: r.status,
      }));
    } catch (err) {
      if (err?.errno !== 1142 && err?.errno !== 1146) throw err;
    }

    process.stdout.write(
      `${JSON.stringify(
        {
          status: 'connected',
          appEnv: config.APP_ENV,
          dataMode: config.DATA_MODE,
          host: config.MYSQL_HOST,
          port: config.MYSQL_PORT,
          mysqlVersion: meta.mysqlVersion,
          databaseName: meta.databaseName,
          currentUser: meta.currentUser,
          serverUtcNow: meta.serverUtcNow,
          tableCount: tables.length,
          migrationLedger: migrationRows ?? 'not_readable_by_runtime_user',
          counts: safeTableCounts,
          dataSources: sourceBreakdown,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  if (err?.code === 'ENV_VALIDATION_FAILED' && Array.isArray(err.issues)) {
    process.stderr.write('[DB STATUS] Invalid environment configuration:\n');
    for (const issue of err.issues) {
      process.stderr.write(`  - ${issue.field}: ${issue.message}\n`);
    }
  } else {
    process.stderr.write(
      `[DB STATUS ERROR] ${err?.code || 'DB_CONNECT_FAILED'}: ${err?.message || 'Unable to connect to MySQL'}\n`,
    );
  }
  process.exitCode = 1;
});
