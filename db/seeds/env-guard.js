const ALLOWED_APP_ENVS = new Set(['development', 'test', 'staging', 'production']);
const ALLOWED_NODE_ENVS = new Set(['development', 'test', 'production']);

const FORBIDDEN_SYSTEM_SCHEMAS = new Set([
  'demo_express',
  'mysql',
  'information_schema',
  'performance_schema',
  'sys',
]);

const ALLOWED_OPERATIONS = new Set([
  'migrate',
  'dev_seed',
  'demo_seed',
  'test_fixture_cleanup',
  'test_run',
]);

function normalizeAndValidateEnv(rawValue, allowedSet, fieldName) {
  if (typeof rawValue !== 'string') {
    const err = new Error(`Missing or invalid ${fieldName}: expected non-empty string`);
    err.code = 'INVALID_ENV_CLASSIFICATION';
    throw err;
  }
  const normalized = rawValue.trim().toLowerCase();
  if (!normalized || !allowedSet.has(normalized)) {
    const err = new Error(`Unsupported ${fieldName} value "${rawValue}" (allowed: ${Array.from(allowedSet).join(', ')})`);
    err.code = 'INVALID_ENV_CLASSIFICATION';
    throw err;
  }
  return normalized;
}

/**
 * Fail-closed target & environment guard protecting demo_express, learnloop_dev, and Production.
 */
export function assertSafeDbTarget({ appEnv, nodeEnv, databaseName, operation }) {
  if (!ALLOWED_OPERATIONS.has(operation)) {
    const err = new Error(`Unsupported database operation classification: ${String(operation)}`);
    err.code = 'UNSUPPORTED_DB_OPERATION';
    throw err;
  }

  const normalizedAppEnv = normalizeAndValidateEnv(appEnv, ALLOWED_APP_ENVS, 'appEnv');
  const normalizedNodeEnv = normalizeAndValidateEnv(nodeEnv, ALLOWED_NODE_ENVS, 'nodeEnv');

  const normalizedDb = typeof databaseName === 'string' ? databaseName.trim().toLowerCase() : '';
  if (!normalizedDb || FORBIDDEN_SYSTEM_SCHEMAS.has(normalizedDb)) {
    const err = new Error(`Target schema "${normalizedDb || '<empty>'}" is strictly forbidden`);
    err.code = 'FORBIDDEN_DATABASE_TARGET';
    throw err;
  }

  const isProdLike =
    normalizedAppEnv === 'production' ||
    normalizedAppEnv === 'staging' ||
    normalizedNodeEnv === 'production';

  if (operation === 'dev_seed' || operation === 'demo_seed' || operation === 'test_fixture_cleanup' || operation === 'test_run') {
    if (isProdLike) {
      const err = new Error(`Operation "${operation}" is strictly blocked in staging/production environments`);
      err.code = 'PROD_SEED_OR_CLEANUP_FORBIDDEN';
      throw err;
    }
  }

  if (operation === 'test_fixture_cleanup' || operation === 'test_run') {
    if (normalizedAppEnv !== 'test' || normalizedNodeEnv !== 'test') {
      const err = new Error(`Operation "${operation}" requires appEnv="test" and nodeEnv="test"`);
      err.code = 'TEST_ENV_MISMATCH';
      throw err;
    }
    if (normalizedDb !== 'learnloop_test') {
      const err = new Error(`Operation "${operation}" is restricted strictly to learnloop_test (received: ${normalizedDb})`);
      err.code = 'TEST_SCHEMA_MISMATCH';
      throw err;
    }
  }

const DEMO_ALLOWED_SCHEMA_PATTERN = /^learnloop_(?:dev|demo|demo_[a-z0-9_]+|cleanroom_[a-z0-9_]+)$/;

  if (operation === 'dev_seed' || operation === 'demo_seed') {
    if (!DEMO_ALLOWED_SCHEMA_PATTERN.test(normalizedDb)) {
      const err = new Error(`Seed operation "${operation}" is restricted to learnloop_dev, learnloop_demo*, or learnloop_cleanroom* schemas (received: ${normalizedDb})`);
      err.code = 'DEV_SCHEMA_MISMATCH';
      throw err;
    }
  }

  if (operation === 'migrate') {
    const isDemoOrScratch = DEMO_ALLOWED_SCHEMA_PATTERN.test(normalizedDb);
    if (!isDemoOrScratch && normalizedDb !== 'learnloop_test' && normalizedDb !== 'learnloop_prod') {
      const err = new Error(`Unrecognized LearnLoop migration target schema: ${normalizedDb}`);
      err.code = 'UNKNOWN_MIGRATION_SCHEMA';
      throw err;
    }
    if (normalizedDb === 'learnloop_prod' && !isProdLike) {
      const err = new Error('Cannot migrate learnloop_prod outside staging/production context');
      err.code = 'PROD_TARGET_ENV_MISMATCH';
      throw err;
    }
    if ((isDemoOrScratch || normalizedDb === 'learnloop_test') && isProdLike) {
      const err = new Error('Cannot migrate dev/test schema inside staging/production context');
      err.code = 'NON_PROD_SCHEMA_IN_PROD';
      throw err;
    }
  }

  return Object.freeze({
    operation,
    databaseName: normalizedDb,
    appEnv: normalizedAppEnv,
    nodeEnv: normalizedNodeEnv,
  });
}
