import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { stdin as processStdin, stdout as processStdout, stderr as processStderr } from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseEnv } from '../config/env.js';
import { createDbGateway } from '../db/gateway.js';
import { AppError } from '../shared/errors/app-error.js';
import { createAuthRepository } from '../modules/identity/auth.repository.js';
import { hashNewPassword } from '../modules/identity/password.service.js';
import { createAuditWriter } from '../modules/trust-governance/audit-writer.js';
import { validateAdminBootstrapPreflight } from './bootstrap-admin-guard.js';

export const BOOTSTRAP_CONFIRMATION = 'CONFIRM_ISOLATED_PLATFORM_ADMIN_BOOTSTRAP';
export const BOOTSTRAP_DB_IDENTITY = 'learnloop_app';

function assertApprovedBootstrapDbIdentity(value, { requireCanonicalValue = false } = {}) {
  const identity = typeof value === 'string' ? value.trim() : '';
  if (!identity || identity !== BOOTSTRAP_DB_IDENTITY || (requireCanonicalValue && value !== identity)) {
    throw new AppError({
      statusCode: 403,
      code: 'BOOTSTRAP_DB_IDENTITY_FORBIDDEN',
      message: 'Bootstrap requires the approved LearnLoop application database identity',
    });
  }
}

function assertLocalBootstrapEnvironment(env) {
  const appEnv = typeof env.APP_ENV === 'string' ? env.APP_ENV.trim().toLowerCase() : '';
  const nodeEnv = typeof env.NODE_ENV === 'string' ? env.NODE_ENV.trim().toLowerCase() : '';
  const databaseName = typeof env.MYSQL_DATABASE === 'string' ? env.MYSQL_DATABASE.trim().toLowerCase() : '';
  const host = typeof env.MYSQL_HOST === 'string' ? env.MYSQL_HOST.trim().toLowerCase() : '';

  if (appEnv !== 'development' || nodeEnv !== 'development') {
    throw new AppError({
      statusCode: 403,
      code: 'BOOTSTRAP_LOCAL_ENV_REQUIRED',
      message: 'Local development environment is required for initial admin bootstrap',
    });
  }
  if (databaseName !== 'learnloop_dev' || !['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new AppError({
      statusCode: 403,
      code: 'BOOTSTRAP_LOCAL_TARGET_REQUIRED',
      message: 'Bootstrap target must be the local LearnLoop development schema',
    });
  }
  // This is a configuration allowlist only; it does not verify live MySQL grants or CURRENT_USER().
  assertApprovedBootstrapDbIdentity(env.MYSQL_USER);
}

async function promptLine(prompt, { stdin, stdout }) {
  const readline = createInterface({ input: stdin, output: stdout });
  try {
    return await readline.question(prompt);
  } finally {
    readline.close();
  }
}

export async function readHiddenInput({ prompt, stdin = processStdin, stdout = processStdout }) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new AppError({
      statusCode: 400,
      code: 'BOOTSTRAP_TTY_REQUIRED',
      message: 'A local interactive TTY is required to enter the bootstrap password safely',
    });
  }

  stdout.write(prompt);
  stdin.setEncoding('utf8');
  stdin.resume();
  const previousRawMode = Boolean(stdin.isRaw);
  stdin.setRawMode(true);

  return new Promise((resolve, reject) => {
    let value = '';
    const cleanup = () => {
      stdin.removeListener('data', onData);
      try {
        stdin.setRawMode(previousRawMode);
      } catch {
        // Preserve the primary input outcome; the process will still terminate safely on failure.
      }
      stdin.pause?.();
      stdout.write('\n');
    };
    const onData = (chunk) => {
      for (const character of String(chunk)) {
        if (character === '\u0003') {
          cleanup();
          reject(new AppError({ statusCode: 400, code: 'BOOTSTRAP_CANCELLED', message: 'Bootstrap was cancelled' }));
          return;
        }
        if (character === '\r' || character === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (character === '\u007f' || character === '\b') {
          value = Array.from(value).slice(0, -1).join('');
          continue;
        }
        if (character >= ' ' && character !== '\u007f') value += character;
      }
    };
    stdin.on('data', onData);
  });
}

export function formatBootstrapFailure(error) {
  const allowedCodes = new Set([
    'BOOTSTRAP_LOCAL_ENV_REQUIRED',
    'BOOTSTRAP_LOCAL_TARGET_REQUIRED',
    'BOOTSTRAP_DB_IDENTITY_FORBIDDEN',
    'BOOTSTRAP_TTY_REQUIRED',
    'BOOTSTRAP_CANCELLED',
    'BOOTSTRAP_PROD_BLOCKED',
    'BOOTSTRAP_ACCOUNT_EXISTS',
    'BOOTSTRAP_ALREADY_COMPLETED',
    'BOOTSTRAP_SCHEMA_NOT_READY',
    'VALIDATION_ERROR',
    'WEAK_OR_BLOCKED_PASSWORD',
  ]);
  const code = allowedCodes.has(error?.code) ? ` (${error.code})` : '';
  return `Bootstrap stopped${code}. No credential or submitted value was written to diagnostics.\n`;
}

/** Local-only CLI. Importing this module has no side effects and never connects to MySQL. */
export async function runBootstrapAdminCli({
  env = process.env,
  argv = process.argv.slice(2),
  stdin = processStdin,
  stdout = processStdout,
  stderr = processStderr,
  promptText = (prompt) => promptLine(prompt, { stdin, stdout }),
  promptSecret = (prompt) => readHiddenInput({ prompt, stdin, stdout }),
  parseConfig = parseEnv,
  createGateway = createDbGateway,
  createRepository = (dbGateway) => createAuthRepository({
    dbGateway,
    auditWriter: createAuditWriter(),
  }),
  hashPassword = hashNewPassword,
  makeUuid = randomUUID,
  now = () => new Date(),
} = {}) {
  if (argv.length > 0) {
    throw new AppError({ statusCode: 400, code: 'BOOTSTRAP_ARGV_FORBIDDEN', message: 'Bootstrap accepts no command-line values' });
  }

  assertLocalBootstrapEnvironment(env);
  const config = parseConfig(env);
  // Validate the parsed connection identity too, before prompting, hashing, or opening the gateway.
  assertApprovedBootstrapDbIdentity(config?.MYSQL_USER, { requireCanonicalValue: true });

  const displayName = await promptText('Initial Platform Admin display name: ');
  const email = await promptText('Initial Platform Admin email: ');
  const reason = await promptText('Reason (20-500 characters): ');
  const confirmationToken = await promptText(`Type ${BOOTSTRAP_CONFIRMATION} to continue: `);
  const password = await promptSecret('Password (input hidden): ');
  const input = validateAdminBootstrapPreflight({
    appEnv: env.APP_ENV,
    nodeEnv: env.NODE_ENV,
    rawInput: { displayName, email, password, reason, confirmationToken },
  });

  const passwordHash = await hashPassword(password, {
    email: input.emailNormalized,
    displayName: input.displayName,
  });
  const dbGateway = createGateway({ config });
  try {
    const authRepository = createRepository(dbGateway);
    const result = await authRepository.bootstrapInitialPlatformAdmin({
      publicId: makeUuid(),
      emailNormalized: input.emailNormalized,
      emailDisplay: input.emailDisplay,
      displayName: input.displayName,
      passwordHash,
      reason: input.reason,
      requestId: makeUuid(),
      now: now(),
    });
    stdout.write('Initial local Platform Admin bootstrap completed.\n');
    return result;
  } finally {
    await dbGateway.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runBootstrapAdminCli().catch((error) => {
    processStderr.write(formatBootstrapFailure(error));
    process.exitCode = 1;
  });
}
