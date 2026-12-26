import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assertSafeDbTarget } from '../../../db/seeds/env-guard.js';

const FORBIDDEN_MIGRATION_SQL = [
  { pattern: /\bSET\s+FOREIGN_KEY_CHECKS\s*=\s*0\b/i, code: 'FORBIDDEN_FK_CHECK_DISABLE', message: 'Migrations must never disable FOREIGN_KEY_CHECKS' },
  { pattern: /\bDROP\s+(?:DATABASE|SCHEMA|TABLE)\b/i, code: 'FORBIDDEN_DROP_DDL', message: 'Forward-only migrations must not contain DROP DATABASE/SCHEMA/TABLE' },
  { pattern: /\bTRUNCATE\s+TABLE\b/i, code: 'FORBIDDEN_TRUNCATE_DDL', message: 'Migrations must not use TRUNCATE TABLE' },
];

const UNSUPPORTED_MIGRATION_CONSTRUCTS = [
  { pattern: /(?:^|\s)DELIMITER\b/i, message: 'DELIMITER directives are outside supported LearnLoop migration SQL grammar' },
];
const MIGRATION_STATUSES = new Set([
  'ACTIVE',
  'NOT_SELECTED_FOR_V1',
  'DESIGN_REQUIRED',
  'DEFERRED',
  'SELECTED_DESIGN_NOT_EXECUTABLE',
]);
const MIGRATION_KINDS = new Set(['migration', 'marker', 'scope']);
const ALLOWED_MIGRATION_MANIFESTS = new Set(['manifest.json', 'manifest.g6-domain.json']);

function createMigrationError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function migrationAdvisoryLockName(databaseName) {
  const databaseDigest = createHash('sha256').update(databaseName, 'utf8').digest('hex').slice(0, 52);
  return `ll:migrate:${databaseDigest}`;
}

async function withMigrationAdvisoryLock(conn, databaseName, callback) {
  const lockName = migrationAdvisoryLockName(databaseName);
  const [lockRows] = await conn.query('SELECT GET_LOCK(?, 0) AS acquired', [lockName]);
  if (Number(lockRows?.[0]?.acquired) !== 1) {
    throw createMigrationError('MIGRATION_LOCK_UNAVAILABLE', 'Another migration runner holds the target database lock');
  }

  let operationError = null;
  try {
    return await callback();
  } catch (error) {
    operationError = error;
    throw error;
  } finally {
    try {
      const [releaseRows] = await conn.query('SELECT RELEASE_LOCK(?) AS released', [lockName]);
      if (Number(releaseRows?.[0]?.released) !== 1) {
        throw createMigrationError('MIGRATION_LOCK_RELEASE_FAILED', 'Migration lock was not released by its owning connection');
      }
    } catch (releaseError) {
      if (operationError) {
        throw new AggregateError(
          [operationError, releaseError],
          'Migration operation failed and its advisory lock could not be confirmed released',
          { cause: operationError },
        );
      }
      throw releaseError;
    }
  }
}

function isContainedPath(rootPath, targetPath) {
  const relativePath = path.relative(rootPath, targetPath);
  return relativePath !== ''
    && relativePath !== '..'
    && !relativePath.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relativePath);
}

async function resolveRegularMigrationFile(rootPath, filename, { errorCode = 'MIGRATION_FILE_MISSING', label = 'migration file' } = {}) {
  const candidate = path.join(rootPath, filename);
  let stats;
  try {
    stats = await fs.lstat(candidate);
  } catch (cause) {
    throw createMigrationError(errorCode, `Unable to read ${label} ${filename}: ${cause.message}`);
  }
  if (!stats.isFile() || stats.isSymbolicLink()) {
    throw createMigrationError('MIGRATION_FILE_TYPE_INVALID', `${label} ${filename} must be a regular file inside the migration directory`);
  }
  let resolved;
  try {
    resolved = await fs.realpath(candidate);
  } catch (cause) {
    throw createMigrationError(errorCode, `Unable to resolve ${label} ${filename}: ${cause.message}`);
  }
  if (!isContainedPath(rootPath, resolved)) {
    throw createMigrationError('MIGRATION_FILE_OUTSIDE_DIRECTORY', `${label} ${filename} resolves outside the migration directory`);
  }
  return resolved;
}

async function findNestedSqlFiles(migrationsRoot, rootEntries) {
  for (const entry of rootEntries.filter((candidate) => candidate.isSymbolicLink())) {
    let targetStats;
    try {
      targetStats = await fs.stat(path.join(migrationsRoot, entry.name));
    } catch {
      // A broken file link is handled by the regular manifest/path validation below.
      continue;
    }
    if (targetStats.isDirectory()) {
      throw createMigrationError(
        'MIGRATION_DIRECTORY_SYMLINK_FORBIDDEN',
        `Migration directories must not contain symbolic links to directories (${entry.name})`,
      );
    }
  }

  const pending = rootEntries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ absolutePath: path.join(migrationsRoot, entry.name), relativePath: entry.name }));
  const nestedSqlFiles = [];

  while (pending.length > 0) {
    const current = pending.pop();
    const entries = await fs.readdir(current.absolutePath, { withFileTypes: true });
    for (const entry of entries) {
      const relativePath = path.join(current.relativePath, entry.name);
      if (entry.isSymbolicLink()) {
        throw createMigrationError(
          'MIGRATION_NESTED_SYMLINK_FORBIDDEN',
          `Nested migration directory entries must not be symbolic links (${relativePath})`,
        );
      }
      if (entry.isDirectory()) {
        pending.push({ absolutePath: path.join(current.absolutePath, entry.name), relativePath });
      } else if (entry.isFile() && /\.sql$/i.test(entry.name)) {
        nestedSqlFiles.push(relativePath);
      }
    }
  }

  return nestedSqlFiles.sort();
}

export function assessMigrationExecutionReadiness(migrations) {
  if (!Array.isArray(migrations)) {
    return Object.freeze({ allowed: false, code: 'MIGRATION_PLAN_INVALID', message: 'Migration execution plan is invalid' });
  }
  if (migrations.length === 0) {
    return Object.freeze({ allowed: false, code: 'NO_ACTIVE_MIGRATIONS', message: 'No migration is selected ACTIVE; refusing database access' });
  }
  const bootstrap = migrations[0];
  if (bootstrap?.version !== '000_schema_migrations' || !Array.isArray(bootstrap.statements) || bootstrap.statements.length === 0) {
    return Object.freeze({ allowed: false, code: 'MISSING_ACTIVE_BOOTSTRAP_MIGRATION', message: 'An ACTIVE migration plan must begin with 000_schema_migrations' });
  }
  return Object.freeze({ allowed: true, code: 'READY', message: null });
}

export function selectMigrationSet(plan, migrationIds, { baseMigrationIds = [] } = {}) {
  if (!Array.isArray(migrationIds) || migrationIds.length === 0) {
    throw createMigrationError('MIGRATION_PROFILE_REQUIRED', 'A named, non-empty migration profile is required');
  }
  if (migrationIds.some((id) => typeof id !== 'string' || id.trim() !== id || id.length === 0)
    || new Set(migrationIds).size !== migrationIds.length) {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Migration profile IDs must be unique non-empty strings');
  }

  const entriesById = new Map((plan.entries ?? []).map((entry) => [entry.id, entry]));
  const allMigrations = plan.allMigrations ?? plan.migrations ?? [];
  const selectedIds = new Set(migrationIds);
  const baseIds = new Set(baseMigrationIds);
  if (baseIds.size !== baseMigrationIds.length || [...baseIds].some((id) => selectedIds.has(id))) {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Profile base and incremental migration IDs must be unique and disjoint');
  }
  for (const id of baseIds) {
    const entry = entriesById.get(id);
    if (!entry || entry.kind !== 'migration' || entry.status !== 'ACTIVE') {
      throw createMigrationError('MIGRATION_PROFILE_BASE_INVALID', `Profile base references an unavailable migration ${id}`);
    }
  }
  for (const id of migrationIds) {
    const entry = entriesById.get(id);
    if (!entry || entry.kind !== 'migration') {
      throw createMigrationError('MIGRATION_PROFILE_INVALID', `Profile references an unknown migration ${id}`);
    }
    if (entry.status !== 'ACTIVE') {
      throw createMigrationError('MIGRATION_PROFILE_NOT_EXECUTABLE', `Profile references non-active migration ${id}`);
    }
    for (const dependencyId of entry.dependsOn ?? []) {
      const dependency = entriesById.get(dependencyId);
      if (!dependency || dependency.kind !== 'migration' || dependency.status !== 'ACTIVE'
        || (!selectedIds.has(dependencyId) && !baseIds.has(dependencyId))) {
        throw createMigrationError(
          'MIGRATION_PROFILE_DEPENDENCY_MISSING',
          `Profile migration ${id} is missing its active migration dependency ${dependencyId}`,
        );
      }
    }
  }

  const profileOrder = new Map(migrationIds.map((id, index) => [id, index]));
  for (const id of migrationIds) {
    const entry = entriesById.get(id);
    if ((entry.dependsOn ?? []).some((dependencyId) => selectedIds.has(dependencyId)
      && profileOrder.get(dependencyId) >= profileOrder.get(id))) {
      throw createMigrationError('MIGRATION_PROFILE_ORDER_INVALID', 'Profile migration IDs must satisfy dependency order');
    }
  }
  const migrationsById = new Map(allMigrations.map((migration) => [migration.version, migration]));
  if (migrationIds.some((id) => !migrationsById.has(id))) {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Profile contains a migration that is not executable');
  }
  const migrations = migrationIds.map((id) => migrationsById.get(id));
  const readiness = baseIds.size > 0
    ? Object.freeze({ allowed: true, code: 'READY_INCREMENTAL', message: null })
    : assessMigrationExecutionReadiness(migrations);
  if (!readiness.allowed) throw createMigrationError(readiness.code, readiness.message);
  return Object.freeze({
    ...plan,
    migrations: Object.freeze(migrations),
    baseMigrationIds: Object.freeze([...baseIds]),
    fullMigrationIds: Object.freeze([...baseIds, ...migrationIds]),
    readiness,
  });
}

export function computeMigrationProfileSha256(profile) {
  const migrationChecksums = Object.fromEntries(Object.entries(profile.migrationChecksums ?? {}).sort(([left], [right]) => left.localeCompare(right)));
  const excluded = profile.excluded && typeof profile.excluded === 'object'
    ? Object.fromEntries(Object.entries(profile.excluded).sort(([left], [right]) => left.localeCompare(right)))
    : profile.excluded;
  const definition = {
    schemaVersion: profile.schemaVersion,
    id: profile.id,
    version: profile.version,
    sourceManifest: profile.sourceManifest,
    sourceManifestSha256: profile.sourceManifestSha256,
    migrationIds: profile.migrationIds,
    migrationChecksums,
    scopeRationale: profile.scopeRationale,
    scopeConstraint: profile.scopeConstraint,
    requiredReferenceData: profile.requiredReferenceData,
    excluded,
  };
  if (Object.hasOwn(profile, 'baseProfile')) definition.baseProfile = profile.baseProfile;
  return createHash('sha256').update(JSON.stringify(definition), 'utf8').digest('hex');
}

export async function loadMigrationProfileRegistry(migrationsDir) {
  try {
    return JSON.parse(await fs.readFile(path.join(migrationsDir, 'profiles.json'), 'utf8'));
  } catch {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Migration profile registry is missing or invalid');
  }
}

export function getMigrationProfileManifestFile(registry, profileId) {
  if (!registry || registry.schemaVersion !== 1 || !Array.isArray(registry.profiles)) {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Migration profile registry is invalid');
  }
  const matches = registry.profiles.filter((candidate) => candidate?.id === profileId);
  if (matches.length !== 1) {
    throw createMigrationError(matches.length === 0 ? 'MIGRATION_PROFILE_UNKNOWN' : 'MIGRATION_PROFILE_INVALID', 'Migration profile is missing or duplicated');
  }
  const filename = matches[0].sourceManifest ?? 'manifest.json';
  if (typeof filename !== 'string' || !ALLOWED_MIGRATION_MANIFESTS.has(filename)) {
    throw createMigrationError('MIGRATION_MANIFEST_INVALID', 'Migration profile references a manifest outside the approved allowlist');
  }
  return filename;
}

export function getMigrationManifestHashes(registry) {
  if (!registry || registry.schemaVersion !== 1 || !Array.isArray(registry.profiles)) {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Migration profile registry is invalid');
  }
  const hashes = {};
  for (const profile of registry.profiles) {
    if (profile?.sourceManifest === undefined) continue;
    if (typeof profile.sourceManifest !== 'string' || !ALLOWED_MIGRATION_MANIFESTS.has(profile.sourceManifest)
      || !/^[a-f0-9]{64}$/.test(profile.sourceManifestSha256 ?? '')) {
      throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Migration profile manifest hash metadata is invalid');
    }
    const priorHash = hashes[profile.sourceManifest];
    if (priorHash && priorHash !== profile.sourceManifestSha256) {
      throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Profiles disagree about a shared migration manifest hash');
    }
    hashes[profile.sourceManifest] = profile.sourceManifestSha256;
  }
  return Object.freeze(hashes);
}

export function resolveMigrationProfile(registry, profileId, plan, { manifestPlans = {} } = {}) {
  if (!registry || registry.schemaVersion !== 1 || !Array.isArray(registry.profiles)) {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Migration profile registry is invalid');
  }
  const matches = registry.profiles.filter((candidate) => candidate?.id === profileId);
  if (matches.length !== 1) {
    throw createMigrationError(matches.length === 0 ? 'MIGRATION_PROFILE_UNKNOWN' : 'MIGRATION_PROFILE_INVALID', 'Migration profile is missing or duplicated');
  }
  const profile = matches[0];
  if (profile.schemaVersion !== 1
    || !Number.isInteger(profile.version) || profile.version < 1
    || !ALLOWED_MIGRATION_MANIFESTS.has(profile.sourceManifest)
    || profile.sourceManifest !== (plan.manifestFile ?? 'manifest.json')
    || !/^[a-f0-9]{64}$/.test(profile.sourceManifestSha256 ?? '')
    || !Array.isArray(profile.migrationIds) || profile.migrationIds.length === 0
    || !profile.migrationChecksums || typeof profile.migrationChecksums !== 'object'
    || Array.isArray(profile.migrationChecksums)) {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Migration profile fields are invalid');
  }
  const expectedDefinitionHash = computeMigrationProfileSha256(profile);
  if (!/^[a-f0-9]{64}$/.test(profile.profileSha256 ?? '') || profile.profileSha256 !== expectedDefinitionHash) {
    throw createMigrationError('MIGRATION_PROFILE_CHECKSUM_MISMATCH', 'Migration profile checksum does not match its definition');
  }
  if (profile.sourceManifestSha256 !== plan.manifestSha256) {
    throw createMigrationError('MIGRATION_PROFILE_MANIFEST_DRIFT', 'Migration source manifest differs from the approved profile definition');
  }
  if (!['PENDING_PO_APPROVAL', 'PO_APPROVED'].includes(profile.status)) {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Migration profile status is invalid');
  }

  const ids = [...profile.migrationIds];
  const checksumIds = Object.keys(profile.migrationChecksums).sort();
  if (new Set(ids).size !== ids.length || ids.some((id) => typeof id !== 'string' || id.length === 0)
    || checksumIds.length !== ids.length || checksumIds.some((id) => !ids.includes(id))) {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Migration profile IDs and checksum entries differ');
  }
  const manifestEntries = new Map((plan.entries ?? []).map((entry) => [entry.id, entry]));
  for (const id of ids) {
    const entry = manifestEntries.get(id);
    if (!entry || entry.kind !== 'migration' || entry.status !== 'ACTIVE') {
      throw createMigrationError('MIGRATION_PROFILE_NOT_EXECUTABLE', `Profile contains a non-active or non-migration entry: ${id}`);
    }
    if (profile.migrationChecksums[id] !== entry.sha256) {
      throw createMigrationError('MIGRATION_PROFILE_MANIFEST_DRIFT', `Profile checksum differs from manifest for ${id}`);
    }
  }
  let baseMigrationIds = [];
  if (Object.hasOwn(profile, 'baseProfile')) {
    const ref = profile.baseProfile;
    if (!ref || ref.id !== 'g5-foundation' || ref.version !== 2 || !/^[a-f0-9]{64}$/.test(ref.profileSha256 ?? '')) {
      throw createMigrationError('MIGRATION_PROFILE_BASE_INVALID', 'Incremental profile base reference is invalid');
    }
    const baseMatches = registry.profiles.filter((candidate) => candidate?.id === ref.id && candidate?.version === ref.version);
    if (baseMatches.length !== 1) throw createMigrationError('MIGRATION_PROFILE_BASE_INVALID', 'Incremental profile base is missing or duplicated');
    const baseProfile = baseMatches[0];
    const baseManifestFile = getMigrationProfileManifestFile(registry, ref.id);
    const basePlan = manifestPlans[baseManifestFile];
    if (!basePlan || baseProfile.sourceManifest !== baseManifestFile) {
      throw createMigrationError('MIGRATION_PROFILE_BASE_INVALID', 'Incremental profile base manifest was not loaded');
    }
    const resolvedBase = resolveMigrationProfile(registry, ref.id, basePlan);
    if (!resolvedBase.approved || resolvedBase.profile.version !== ref.version || resolvedBase.profileSha256 !== ref.profileSha256) {
      throw createMigrationError('MIGRATION_PROFILE_BASE_INVALID', 'Incremental profile does not bind to the approved G5 base');
    }
    baseMigrationIds = [...resolvedBase.profile.migrationIds];
    const g6Entries = new Map((plan.entries ?? []).map((entry) => [entry.id, entry]));
    for (const baseId of baseMigrationIds) {
      const baseEntry = g6Entries.get(baseId);
      if (!baseEntry || baseEntry.kind !== 'migration' || baseEntry.sha256 !== resolvedBase.profile.migrationChecksums[baseId]) {
        throw createMigrationError('MIGRATION_PROFILE_BASE_INVALID', `G6 manifest does not preserve approved G5 migration ${baseId}`);
      }
    }
  }
  const selectedPlan = selectMigrationSet(plan, ids, { baseMigrationIds });
  if (profile.status === 'PENDING_PO_APPROVAL') {
    if (profile.approval !== null && profile.approval !== undefined) {
      throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Pending profile must not contain an approval record');
    }
    return Object.freeze({
      profile: Object.freeze(profile),
      profileSha256: expectedDefinitionHash,
      plan: selectedPlan,
      baseProfile: Object.freeze([...baseMigrationIds]),
      fullMigrationIds: selectedPlan.fullMigrationIds,
      approved: false,
    });
  }

  const approval = profile.approval;
  if (!approval || approval.authority !== 'PO'
    || typeof approval.decisionRef !== 'string' || approval.decisionRef.trim() === ''
    || typeof approval.approvedAt !== 'string' || Number.isNaN(Date.parse(approval.approvedAt))
    || approval.profileSha256 !== expectedDefinitionHash) {
    throw createMigrationError('MIGRATION_PROFILE_INVALID', 'Owner approval must identify and hash this exact migration profile');
  }
  return Object.freeze({
    profile: Object.freeze(profile),
    profileSha256: expectedDefinitionHash,
    plan: selectedPlan,
    baseProfile: Object.freeze([...baseMigrationIds]),
    fullMigrationIds: selectedPlan.fullMigrationIds,
    approved: true,
  });
}

function validateBlockedMarker(content, filename) {
  const hasBlockedStatus = /^\s*STATUS:\s*BLOCKED\b[^\r\n]*$/im.test(content);
  const hasExecutionBoundary = /^\s*Execution boundary:\s*$/im.test(content);
  if (!hasBlockedStatus || !hasExecutionBoundary) {
    throw createMigrationError('MIGRATION_MARKER_INVALID', `Blocked marker ${filename} is missing its BLOCKED status or execution boundary`);
  }
}

export function computeMigrationChecksum(sqlText) {
  const normalized = String(sqlText).replace(/\r\n/g, '\n').trim();
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/**
 * Tokenize and split MySQL SQL scripts fail-closed (supports LearnLoop DDL/DML subset only):
 * - Preserves semicolons inside single-quoted ('...'), double-quoted ("..."), and backtick (`...`) segments
 * - Handles MySQL backslash escapes (\') & doubled-quote escapes (''), plus --[whitespace], #, and /* *\/ comments
 * - Fails closed on unterminated quotes/comments, conditional /*! comments, or DELIMITER directives
 */
export function splitSqlStatements(sqlText) {
  const src = String(sqlText ?? '');
  const statements = [];
  let buf = '';
  let i = 0;
  const len = src.length;

  const flush = () => {
    const trimmed = buf.trim();
    if (trimmed) {
      for (const rule of UNSUPPORTED_MIGRATION_CONSTRUCTS) {
        if (rule.pattern.test(trimmed)) {
          throw createMigrationError('UNSUPPORTED_MIGRATION_SQL_SYNTAX', rule.message);
        }
      }
      statements.push(trimmed);
    }
    buf = '';
  };

  while (i < len) {
    const ch = src[i];
    const next = i + 1 < len ? src[i + 1] : '';

    // Single-quoted or double-quoted string literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      buf += ch;
      i += 1;
      let closed = false;
      while (i < len) {
        const cur = src[i];
        if (cur === '\\') {
          if (i + 1 >= len) {
            throw createMigrationError('SQL_SYNTAX_ERROR', 'Unterminated backslash escape inside quoted literal');
          }
          buf += cur + src[i + 1];
          i += 2;
          continue;
        }
        buf += cur;
        if (cur === quote) {
          if (i + 1 < len && src[i + 1] === quote) {
            buf += src[i + 1];
            i += 2;
            continue;
          }
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw createMigrationError('SQL_SYNTAX_ERROR', `Unterminated ${quote} string literal in migration SQL`);
      }
      continue;
    }

    // Backtick-quoted identifier (no backslash escaping in MySQL; doubled `` escapes)
    if (ch === '`') {
      buf += ch;
      i += 1;
      let closed = false;
      while (i < len) {
        const cur = src[i];
        buf += cur;
        if (cur === '`') {
          if (i + 1 < len && src[i + 1] === '`') {
            buf += src[i + 1];
            i += 2;
            continue;
          }
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw createMigrationError('SQL_SYNTAX_ERROR', 'Unterminated backtick identifier in migration SQL');
      }
      continue;
    }

    // Line comment: '#' OR '--' followed by whitespace / EOF (MySQL rule)
    if (ch === '#' || (ch === '-' && next === '-' && (i + 2 >= len || /[\s]/.test(src[i + 2])))) {
      i += ch === '#' ? 1 : 2;
      while (i < len && src[i] !== '\n') {
        i += 1;
      }
      buf += ' ';
      continue;
    }

    // Block comment: '/* ... */' (fail-closed on /*! conditional comments or unterminated block comment)
    if (ch === '/' && next === '*') {
      if (i + 2 < len && src[i + 2] === '!') {
        throw createMigrationError('UNSUPPORTED_MIGRATION_SQL_SYNTAX', 'MySQL conditional /*! comments are unsupported in migrations');
      }
      i += 2;
      const endIdx = src.indexOf('*/', i);
      if (endIdx === -1) {
        throw createMigrationError('SQL_SYNTAX_ERROR', 'Unterminated /* ... */ block comment in migration SQL');
      }
      i = endIdx + 2;
      buf += ' ';
      continue;
    }

    if (ch === ';') {
      flush();
      i += 1;
      continue;
    }

    buf += ch;
    i += 1;
  }

  flush();
  return statements;
}

/**
 * Validate SQL migration content statically against forward-only & FK safety rules.
 */
export function validateMigrationSqlSafety(sqlText, filename = '<unknown>') {
  const statements = splitSqlStatements(sqlText);
  const normalizedSql = statements.join(';\n');
  for (const rule of FORBIDDEN_MIGRATION_SQL) {
    if (rule.pattern.test(normalizedSql)) {
      throw createMigrationError(rule.code, `${filename}: ${rule.message}`);
    }
  }
  return statements;
}

/**
 * Inspect migration directory, detecting unblocked SQL batches, checksums, duplicate prefixes, and blocked files.
 * Never auto-runs SQL or bypasses BLOCKED placeholder markers.
 */
export async function loadMigrationPlan(migrationsDir, {
  manifestFile = 'manifest.json',
  expectedManifestSha256ByFile = {},
} = {}) {
  if (typeof manifestFile !== 'string' || !ALLOWED_MIGRATION_MANIFESTS.has(manifestFile)) {
    throw createMigrationError('MIGRATION_MANIFEST_INVALID', 'Migration manifest is outside the approved allowlist');
  }
  let migrationsRoot;
  try {
    migrationsRoot = await fs.realpath(migrationsDir);
  } catch (cause) {
    throw createMigrationError('MIGRATION_DIRECTORY_INVALID', `Unable to resolve migration directory: ${cause.message}`);
  }
  const directoryEntries = await fs.readdir(migrationsRoot, { withFileTypes: true });
  const nestedSqlFiles = await findNestedSqlFiles(migrationsRoot, directoryEntries);
  if (nestedSqlFiles.length > 0) {
    throw createMigrationError(
      'MIGRATION_NESTED_SQL_FORBIDDEN',
      `Migration SQL must be stored directly in the migration directory; nested SQL files found: ${nestedSqlFiles.join(', ')}`,
    );
  }
  const physicalFiles = directoryEntries
    .filter((entry) => (entry.isFile() || entry.isSymbolicLink())
      && (/\.sql$/i.test(entry.name) || /\.blocked/i.test(entry.name) || /\.txt$/i.test(entry.name)))
    .map((entry) => entry.name)
    .sort();
  const sqlFiles = physicalFiles.filter((filename) => /\.sql$/i.test(filename));
  const markerFiles = physicalFiles.filter((filename) => !/\.sql$/i.test(filename));
  for (const filename of sqlFiles) {
    if (!/^\d{3}[a-z]?_[a-z0-9][a-z0-9_-]*\.sql$/.test(filename)) {
      throw createMigrationError('MIGRATION_FILE_NAME_INVALID', `SQL migration filename ${filename} does not follow the required lower-case batch naming convention`);
    }
  }
  for (const filename of markerFiles) {
    if (!/^\d{3}[a-z]?_.+\.BLOCKED\.txt$/.test(filename)) {
      throw createMigrationError('MIGRATION_MARKER_NAME_INVALID', `Marker filename ${filename} does not follow the required batch .BLOCKED.txt convention`);
    }
  }
  let manifest;
  let manifestSha256;
  try {
    const safeManifestPath = await resolveRegularMigrationFile(migrationsRoot, manifestFile, {
      errorCode: 'MIGRATION_MANIFEST_INVALID', label: 'migration manifest',
    });
    const manifestText = await fs.readFile(safeManifestPath, 'utf8');
    manifestSha256 = createHash('sha256').update(manifestText, 'utf8').digest('hex');
    const expectedHash = expectedManifestSha256ByFile[manifestFile];
    if (expectedHash !== undefined && (!/^[a-f0-9]{64}$/.test(expectedHash) || manifestSha256 !== expectedHash)) {
      throw createMigrationError('MIGRATION_MANIFEST_HASH_MISMATCH', 'Migration source manifest SHA-256 differs from its registered profile hash');
    }
    manifest = JSON.parse(manifestText);
  } catch (cause) {
    if (cause?.code === 'MIGRATION_FILE_TYPE_INVALID' || cause?.code === 'MIGRATION_FILE_OUTSIDE_DIRECTORY'
      || cause?.code === 'MIGRATION_MANIFEST_HASH_MISMATCH') throw cause;
    throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Unable to read valid migration manifest: ${cause.message}`);
  }

  if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.entries)) {
    throw createMigrationError('MIGRATION_MANIFEST_INVALID', 'Migration manifest must use schemaVersion 1 and include entries');
  }

  // Versioned snapshots may repeat the same historical migration IDs, but all physical
  // migration/marker files must be registered identically by at least one allowlisted snapshot.
  const inventoryById = new Map();
  const registeredPhysicalFiles = new Set();
  for (const inventoryManifestFile of ALLOWED_MIGRATION_MANIFESTS) {
    try {
      await fs.lstat(path.join(migrationsRoot, inventoryManifestFile));
    } catch (cause) {
      if (cause.code === 'ENOENT' && inventoryManifestFile !== manifestFile) continue;
      throw cause;
    }
    let inventoryManifest;
    try {
      const safePath = await resolveRegularMigrationFile(migrationsRoot, inventoryManifestFile, {
        errorCode: 'MIGRATION_MANIFEST_INVALID', label: 'migration manifest',
      });
      const inventoryText = await fs.readFile(safePath, 'utf8');
      const inventoryHash = createHash('sha256').update(inventoryText, 'utf8').digest('hex');
      const expectedInventoryHash = expectedManifestSha256ByFile[inventoryManifestFile];
      if (expectedInventoryHash !== undefined
        && (!/^[a-f0-9]{64}$/.test(expectedInventoryHash) || inventoryHash !== expectedInventoryHash)) {
        throw createMigrationError('MIGRATION_MANIFEST_HASH_MISMATCH', `Migration source manifest ${inventoryManifestFile} SHA-256 differs from its registered profile hash`);
      }
      inventoryManifest = JSON.parse(inventoryText);
    } catch (cause) {
      if (cause?.code === 'MIGRATION_FILE_TYPE_INVALID' || cause?.code === 'MIGRATION_FILE_OUTSIDE_DIRECTORY'
        || cause?.code === 'MIGRATION_MANIFEST_HASH_MISMATCH') throw cause;
      throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Unable to read valid migration manifest ${inventoryManifestFile}: ${cause.message}`);
    }
    if (!inventoryManifest || inventoryManifest.schemaVersion !== 1 || !Array.isArray(inventoryManifest.entries)) {
      throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Migration manifest ${inventoryManifestFile} is invalid`);
    }
    const seenIds = new Set();
    const seenPaths = new Set();
    for (const entry of inventoryManifest.entries) {
      if (!entry || typeof entry.id !== 'string' || !entry.id || seenIds.has(entry.id)
        || !MIGRATION_KINDS.has(entry.kind) || !Array.isArray(entry.dependsOn)) {
        throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Migration manifest ${inventoryManifestFile} has invalid or duplicate entries`);
      }
      seenIds.add(entry.id);
      if (entry.kind === 'scope') continue;
      if (typeof entry.file !== 'string' || path.basename(entry.file) !== entry.file || entry.file.includes('/') || entry.file.includes('\\')) {
        throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Migration manifest ${inventoryManifestFile} contains an unsafe file reference`);
      }
      if (seenPaths.has(entry.file)) throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Migration manifest ${inventoryManifestFile} has a duplicate file path`);
      seenPaths.add(entry.file);
      registeredPhysicalFiles.add(entry.file);
      const comparable = JSON.stringify({ id: entry.id, kind: entry.kind, status: entry.status, file: entry.file, sha256: entry.sha256, dependsOn: entry.dependsOn });
      const prior = inventoryById.get(entry.id);
      if (prior && prior !== comparable) {
        throw createMigrationError('MIGRATION_MANIFEST_VERSION_CONFLICT', `Versioned manifests disagree about migration ${entry.id}`);
      }
      inventoryById.set(entry.id, comparable);
    }
  }

  const byId = new Map();
  const declaredFiles = [];
  const normalizedEntries = [];
  for (const entry of manifest.entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw createMigrationError('MIGRATION_MANIFEST_INVALID', 'Every migration manifest entry must be an object');
    }
    const { id, kind, status, file, sha256, dependsOn } = entry;
    if (typeof id !== 'string' || !id || byId.has(id)) {
      throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Migration manifest has a missing or duplicate id: ${String(id)}`);
    }
    if (!Object.hasOwn(entry, 'id') || !Object.hasOwn(entry, 'kind') || !Object.hasOwn(entry, 'status')
      || !Object.hasOwn(entry, 'dependsOn')
      || !MIGRATION_KINDS.has(kind) || !MIGRATION_STATUSES.has(status) || !Array.isArray(dependsOn)
      || dependsOn.some((dependency) => typeof dependency !== 'string')
      || new Set(dependsOn).size !== dependsOn.length) {
      throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Migration manifest entry ${id} has invalid kind, status, or dependencies`);
    }
    if (kind === 'scope') {
      if (!Object.hasOwn(entry, 'file') || !Object.hasOwn(entry, 'sha256')
        || status !== 'DEFERRED' || file !== null || sha256 !== null) {
        throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Non-migration scope ${id} must be DEFERRED and have no file or checksum`);
      }
    } else {
      if (!Object.hasOwn(entry, 'file') || typeof file !== 'string' || path.basename(file) !== file || file.includes('/') || file.includes('\\')) {
        throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Migration manifest entry ${id} must name a local file`);
      }
      const expectedExtension = kind === 'migration' ? '.sql' : '.BLOCKED.txt';
      if (!file.endsWith(expectedExtension) || id !== file.slice(0, -expectedExtension.length)) {
        throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Migration manifest entry ${id} has a file/type mismatch`);
      }
      if (kind === 'marker' && status === 'ACTIVE') {
        throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Blocked marker ${id} cannot be ACTIVE`);
      }
      if (kind === 'migration' && (!/^[a-f0-9]{64}$/.test(sha256 || ''))) {
        throw createMigrationError('MIGRATION_CHECKSUM_MISSING', `Migration ${id} requires a 64-character SHA-256 checksum`);
      }
      if (kind === 'marker' && sha256 !== null) {
        throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Blocked marker ${id} must not declare an executable SQL checksum`);
      }
      if (kind === 'marker' && !Object.hasOwn(entry, 'sha256')) {
        throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Blocked marker ${id} must explicitly declare a null SQL checksum`);
      }
      declaredFiles.push(file);
    }
    const previousSha256 = Object.freeze([...(entry.previousSha256 ?? [])]);
    const normalized = Object.freeze({ id, kind, status, file, sha256, previousSha256, dependsOn: Object.freeze([...dependsOn]) });
    byId.set(id, normalized);
    normalizedEntries.push(normalized);
  }

  const sortedDeclaredFiles = [...declaredFiles].sort();
  if (new Set(sortedDeclaredFiles).size !== sortedDeclaredFiles.length) {
    throw createMigrationError('MIGRATION_MANIFEST_INVALID', 'A migration file is declared more than once');
  }
  if (JSON.stringify([...registeredPhysicalFiles].sort()) !== JSON.stringify(physicalFiles)) {
    const missing = [...registeredPhysicalFiles].filter((file) => !physicalFiles.includes(file)).sort();
    const unlisted = physicalFiles.filter((file) => !registeredPhysicalFiles.has(file));
    throw createMigrationError(
      missing.length > 0 ? 'MIGRATION_FILE_MISSING' : 'MIGRATION_MANIFEST_MISMATCH',
      `Migration manifest does not match disk files (missing: ${missing.join(', ') || 'none'}; unlisted: ${unlisted.join(', ') || 'none'})`,
    );
  }

  const seenPrefixes = new Map();
  for (const fileName of physicalFiles) {
    const match = /^(\d{3}[a-z]?)_/.exec(fileName);
    if (!match) continue;
    const prefix = match[1].toLowerCase();
    if (seenPrefixes.has(prefix)) {
      throw createMigrationError(
        'DUPLICATE_MIGRATION_VERSION',
        `Duplicate migration batch prefix "${prefix}": ${seenPrefixes.get(prefix)} vs ${fileName}`,
      );
    }
    seenPrefixes.set(prefix, fileName);
  }

  const indegree = new Map(normalizedEntries.map((entry) => [entry.id, 0]));
  const children = new Map(normalizedEntries.map((entry) => [entry.id, []]));
  for (const entry of normalizedEntries) {
    for (const dependency of entry.dependsOn) {
      if (!byId.has(dependency)) {
        throw createMigrationError('MIGRATION_DEPENDENCY_MISSING', `Migration ${entry.id} depends on unknown entry ${dependency}`);
      }
      indegree.set(entry.id, indegree.get(entry.id) + 1);
      children.get(dependency).push(entry.id);
      if (entry.status === 'ACTIVE' && byId.get(dependency).status !== 'ACTIVE') {
        throw createMigrationError(
          'BLOCKED_MIGRATION_DEPENDENCY',
          `Active migration ${entry.id} depends on non-active ${byId.get(dependency).status} entry ${dependency}`,
        );
      }
    }
    if (entry.status === 'ACTIVE' && entry.kind !== 'migration') {
      throw createMigrationError('MIGRATION_MANIFEST_INVALID', `Only executable SQL migrations may be ACTIVE (${entry.id})`);
    }
  }

  const queue = normalizedEntries.filter((entry) => indegree.get(entry.id) === 0).map((entry) => entry.id);
  const topologicalIds = [];
  while (queue.length > 0) {
    const id = queue.shift();
    topologicalIds.push(id);
    for (const child of children.get(id)) {
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) queue.push(child);
    }
  }
  if (topologicalIds.length !== normalizedEntries.length) {
    throw createMigrationError('MIGRATION_DEPENDENCY_CYCLE', 'Migration manifest dependency graph contains a cycle');
  }

  const loadedById = new Map();
  for (const entry of normalizedEntries.filter((candidate) => candidate.kind === 'migration')) {
    const safePath = await resolveRegularMigrationFile(migrationsRoot, entry.file);
    const content = await fs.readFile(safePath, 'utf8');
    const actualChecksum = computeMigrationChecksum(content);
    if (actualChecksum !== entry.sha256) {
      throw createMigrationError('MIGRATION_CHECKSUM_MISMATCH', `Migration checksum does not match manifest for ${entry.id}`);
    }
    const statements = validateMigrationSqlSafety(content, entry.file);
    loadedById.set(entry.id, Object.freeze({
      version: entry.id,
      fileName: entry.file,
      checksumSha256: actualChecksum,
      statements,
      status: entry.status,
      dependsOn: entry.dependsOn,
    }));
  }

  for (const entry of normalizedEntries.filter((candidate) => candidate.kind === 'marker')) {
    const safePath = await resolveRegularMigrationFile(migrationsRoot, entry.file, { label: 'blocked marker' });
    validateBlockedMarker(await fs.readFile(safePath, 'utf8'), entry.file);
  }

  const allMigrations = topologicalIds
    .map((id) => loadedById.get(id))
    .filter(Boolean);
  const migrations = allMigrations.filter((migration) => migration.status === 'ACTIVE');
  const readiness = assessMigrationExecutionReadiness(migrations);
  const blockedFiles = normalizedEntries.filter((entry) => entry.kind === 'marker').map((entry) => entry.file).sort();
  return Object.freeze({
    migrations: Object.freeze(migrations),
    allMigrations: Object.freeze(allMigrations),
    manifestSha256,
    manifestFile,
    readiness,
    entries: Object.freeze(normalizedEntries),
    blockedFiles: Object.freeze(blockedFiles),
  });
}

/**
 * Execute forward-only migration plan against an injected DB gateway facade ONLY when target passes guardrails
 * and no unresolved BLOCKED gap blocks execution. Never called automatically at app boot.
 */
export async function runMigrations(options = {}) {
  if (Object.prototype.hasOwnProperty.call(options, 'allowPartialWithBlockedDependencies')) {
    throw createMigrationError('MIGRATION_BYPASS_REMOVED', 'Partial execution override is no longer supported');
  }
  const { migrationsDir, dbGateway, appEnv, nodeEnv, databaseName, profileId, nowMs = () => Date.now() } = options;
  const registry = await loadMigrationProfileRegistry(migrationsDir);
  const manifestFile = getMigrationProfileManifestFile(registry, profileId);
  const manifestHashes = getMigrationManifestHashes(registry);
  const loadedPlan = await loadMigrationPlan(migrationsDir, { manifestFile, expectedManifestSha256ByFile: manifestHashes });
  if (!loadedPlan.readiness.allowed) throw createMigrationError(loadedPlan.readiness.code, loadedPlan.readiness.message);
  const manifestPlans = { [manifestFile]: loadedPlan };
  const profileRecord = registry.profiles.find((candidate) => candidate?.id === profileId);
  if (profileRecord?.baseProfile) {
    const baseManifestFile = getMigrationProfileManifestFile(registry, profileRecord.baseProfile.id);
    if (!Object.hasOwn(manifestPlans, baseManifestFile)) {
      manifestPlans[baseManifestFile] = await loadMigrationPlan(migrationsDir, {
        manifestFile: baseManifestFile,
        expectedManifestSha256ByFile: manifestHashes,
      });
    }
  }
  const profileResult = resolveMigrationProfile(registry, profileId, loadedPlan, { manifestPlans });
  if (!profileResult.approved) {
    throw createMigrationError('MIGRATION_PROFILE_NOT_APPROVED', 'Migration profile is not owner-approved for its exact checksum');
  }
  const selectedPlan = profileResult.plan;
  const { migrations, entries, blockedFiles } = selectedPlan;
  const selectedIds = new Set(profileResult.fullMigrationIds ?? profileResult.profile.migrationIds);
  const baseMigrationIds = profileResult.baseProfile ?? [];
  const bootstrap = baseMigrationIds.length > 0 ? null : migrations[0];
  assertSafeDbTarget({ appEnv, nodeEnv, databaseName, operation: 'migrate' });

  const appliedVersions = [];
  const alreadyAppliedVersions = [];

  await dbGateway.withConnection(async (conn) => {
    await withMigrationAdvisoryLock(conn, databaseName, async () => {
    let bootstrapDurationMs = 0;
    if (bootstrap) {
      const bootstrapStart = nowMs();
      for (let statementIndex = 0; statementIndex < bootstrap.statements.length; statementIndex += 1) {
        const stmt = bootstrap.statements[statementIndex];
        const ifNotExistsStmt = stmt.replace(/^CREATE TABLE\s+/i, 'CREATE TABLE IF NOT EXISTS ');
        try {
          await conn.execute(ifNotExistsStmt);
        } catch (cause) {
          const error = createMigrationError(
            'MIGRATION_STATEMENT_FAILED',
            `Migration ${bootstrap.version} failed at statement ${statementIndex + 1}; MySQL DDL may be partially applied. Stop for operator inspection before retrying.`,
          );
          error.migrationVersion = bootstrap.version;
          error.statementIndex = statementIndex + 1;
          error.cause = cause;
          throw error;
        }
      }
      bootstrapDurationMs = Math.max(0, Math.round(nowMs() - bootstrapStart));
    }

    const ledgerResult = await conn.query(
      'SELECT version, checksum_sha256, status FROM schema_migrations ORDER BY version ASC',
    );
    const existingRows = Array.isArray(ledgerResult) ? ledgerResult[0] : null;
    if (!Array.isArray(existingRows)) {
      throw createMigrationError('MIGRATION_LEDGER_INVALID', 'Migration ledger query did not return a row array; no migration DDL was executed.');
    }
    const ledgerVersions = new Set();
    for (const row of existingRows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)
        || typeof row.version !== 'string' || row.version.trim() !== row.version || row.version.length === 0
        || typeof row.checksum_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(row.checksum_sha256)
        || typeof row.status !== 'string') {
        throw createMigrationError('MIGRATION_LEDGER_INVALID', 'Migration ledger contains a malformed row; no migration DDL was executed.');
      }
      if (ledgerVersions.has(row.version)) {
        throw createMigrationError('MIGRATION_LEDGER_DUPLICATE_VERSION', 'Migration ledger contains duplicate version rows; no migration DDL was executed.');
      }
      ledgerVersions.add(row.version);
    }
    const appliedMap = new Map(existingRows.map((row) => [row.version, row]));
    const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
    for (const baseId of baseMigrationIds) {
      if (!appliedMap.has(baseId)) {
        throw createMigrationError('MIGRATION_PROFILE_BASE_NOT_APPLIED', `Approved base migration ${baseId} is missing from the target ledger; incremental migration was not executed.`);
      }
    }
    for (const row of existingRows) {
      const priorEntry = entriesById.get(row.version);
      if (!priorEntry || priorEntry.kind !== 'migration') {
        throw createMigrationError('MIGRATION_HISTORY_UNKNOWN', `schema_migrations contains an unlisted version ${String(row.version)}`);
      }
      if (priorEntry.status !== 'ACTIVE') {
        throw createMigrationError('MIGRATION_HISTORY_NOT_SELECTED', `schema_migrations contains a non-active migration ${row.version}`);
      }
      if (!selectedIds.has(row.version)) {
        throw createMigrationError('MIGRATION_HISTORY_OUTSIDE_PROFILE', `schema_migrations contains a migration outside the requested profile: ${row.version}`);
      }
      if (row.status !== 'applied') {
        throw createMigrationError(
          'MIGRATION_INVALID_PRIOR_STATUS',
          `Migration ${row.version} has non-applied status "${String(row.status)}" in schema_migrations`,
        );
      }
      // `previousSha256` lists earlier texts of the same migration that differed only in comments.
      if (row.checksum_sha256 !== priorEntry.sha256 && !priorEntry.previousSha256?.includes(row.checksum_sha256)) {
        throw createMigrationError(
          'MIGRATION_CHECKSUM_MISMATCH',
          `Migration checksum mismatch for ${row.version}: previously applied script differs from manifest`,
        );
      }
    }

    for (const row of existingRows) {
      const priorEntry = entriesById.get(row.version);
      const missingDependencies = priorEntry.dependsOn.filter((dependency) => !appliedMap.has(dependency));
      if (missingDependencies.length > 0) {
        throw createMigrationError(
          'MIGRATION_HISTORY_DEPENDENCY_GAP',
          `Migration history is inconsistent: ${row.version} is applied without prerequisite ${missingDependencies.join(', ')}; no pending migration was executed.`,
        );
      }
    }

    for (const mig of migrations) {
      const prior = appliedMap.get(mig.version);
      if (prior) {
        alreadyAppliedVersions.push(mig.version);
        continue;
      }

      if (bootstrap && mig.version === bootstrap.version) {
        try {
          await conn.execute(
            'INSERT INTO schema_migrations (version, checksum_sha256, description, execution_ms, status) VALUES (?, ?, ?, ?, ?)',
            [mig.version, mig.checksumSha256, mig.version, bootstrapDurationMs, 'applied'],
          );
        } catch (cause) {
          const error = createMigrationError(
            'MIGRATION_LEDGER_WRITE_FAILED',
            `Migration ${mig.version} schema was created but its ledger row was not confirmed; stop for operator inspection before retrying.`,
          );
          error.migrationVersion = mig.version;
          error.cause = cause;
          throw error;
        }
        appliedVersions.push(mig.version);
        continue;
      }

      const start = nowMs();
      let failedStatementIndex;
      try {
        for (let statementIndex = 0; statementIndex < mig.statements.length; statementIndex += 1) {
          failedStatementIndex = statementIndex + 1;
          await conn.execute(mig.statements[statementIndex]);
        }
      } catch (cause) {
        const error = createMigrationError(
          'MIGRATION_STATEMENT_FAILED',
          `Migration ${mig.version} failed while applying DDL; earlier statements may have committed. Stop for operator schema/history inspection before retrying.`,
        );
        error.migrationVersion = mig.version;
        if (Number.isInteger(failedStatementIndex)) error.statementIndex = failedStatementIndex;
        error.cause = cause;
        throw error;
      }
      const durationMs = Math.max(0, Math.round(nowMs() - start));

      try {
        await conn.execute(
          'INSERT INTO schema_migrations (version, checksum_sha256, description, execution_ms, status) VALUES (?, ?, ?, ?, ?)',
          [mig.version, mig.checksumSha256, mig.version, durationMs, 'applied'],
        );
      } catch (cause) {
        const error = createMigrationError(
          'MIGRATION_LEDGER_WRITE_FAILED',
          `Migration ${mig.version} DDL completed but its ledger row was not confirmed; stop for operator inspection before retrying.`,
        );
        error.migrationVersion = mig.version;
        error.cause = cause;
        throw error;
      }
      appliedVersions.push(mig.version);
    }
    });
  });

  return Object.freeze({ appliedVersions, alreadyAppliedVersions, blockedFiles });
}
