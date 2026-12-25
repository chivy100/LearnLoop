import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { parseEnv } from './config/env.js';
import { describeEnvFiles, loadEnvFiles } from './config/env-files.js';
import { createFoundationApp } from './http/app.js';
import { createOrgAssignmentRuntime } from './http/org-assignment-runtime.js';
import { createLogger, resolveLogFormat } from './infra/logger.js';

export const TOTAL_SHUTDOWN_DEADLINE_MS = 30_000;

function normalizeHooks(hooks, name) {
  const normalized = Array.isArray(hooks) ? hooks : [hooks];
  if (normalized.some((hook) => typeof hook !== 'function')) {
    throw new Error(`${name} must be a function or an array of functions`);
  }
  return Object.freeze([...normalized]);
}

/**
 * Build fail-fast backend HTTP runtime without auto-connecting MySQL.
 * Reads rawEnv only; CLI entrypoints load env files via config/env-files.js (no dotenv package).
 */
export function createServerRuntime({
  rawEnv = process.env,
  registerRoutes,
  mailer = null,
  checkDatabase,
  now = () => new Date(),
  accountClosureParticipants = [],
  closeResources = async () => {},
  forceCloseResources = async () => {},
  shutdownDeadlineMs = TOTAL_SHUTDOWN_DEADLINE_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  if (!Number.isInteger(shutdownDeadlineMs) || shutdownDeadlineMs < 1) {
    throw new Error('shutdownDeadlineMs must be a positive integer');
  }
  const config = parseEnv(rawEnv);
  const logFormat = resolveLogFormat(config);
  const logger = createLogger({ level: config.LOG_LEVEL, format: logFormat });
  const orgAssignmentRuntime = createOrgAssignmentRuntime({
    config,
    logger,
    mailer,
    now,
    accountClosureParticipants,
  });
  const cleanupHooks = [orgAssignmentRuntime.close, ...normalizeHooks(closeResources, 'closeResources')];
  const forceCleanupHooks = [orgAssignmentRuntime.close, ...normalizeHooks(forceCloseResources, 'forceCloseResources')];
  const composedRegisterRoutes = (app) => {
    orgAssignmentRuntime.registerRoutes(app);
    if (typeof registerRoutes === 'function') registerRoutes(app);
  };
  const registerPreBodyMiddleware = (app) => orgAssignmentRuntime.registerPreBodyMiddleware(app);
  let ready = false;
  const app = createFoundationApp({
    config,
    logger,
    registerPreBodyMiddleware,
    registerRoutes: composedRegisterRoutes,
    getReadiness: () => ready,
    checkDatabase: checkDatabase ?? orgAssignmentRuntime.checkDatabase,
    accessLog: logFormat === 'pretty',
  });
  const server = http.createServer(app);
  const activeSockets = new Set();
  server.on('connection', (socket) => {
    activeSockets.add(socket);
    socket.once('close', () => activeSockets.delete(socket));
  });
  server.once('listening', () => { ready = true; });
  let shutdownPromise = null;

  async function runHooks(hooks) {
    let failed = false;
    for (const hook of hooks) {
      try {
        await hook();
      } catch {
        failed = true;
      }
    }
    if (failed) {
      const error = new Error('LearnLoop resource cleanup failed');
      error.code = 'SERVER_RESOURCE_CLEANUP_FAILED';
      throw error;
    }
  }

  function forceClose() {
    try {
      server.closeAllConnections?.();
    } catch {
      // Socket destruction below remains the fallback.
    }
    for (const socket of activeSockets) {
      try {
        socket.destroy();
      } catch {
        // Continue closing remaining connections.
      }
    }
    const forcedCleanupResults = [];
    for (const hook of forceCleanupHooks) {
      try {
        forcedCleanupResults.push(Promise.resolve(hook()));
      } catch {
        forcedCleanupResults.push(Promise.reject(new Error('forced cleanup hook failed')));
      }
    }
    void Promise.allSettled(forcedCleanupResults).then((results) => {
      if (!results.some((result) => result.status === 'rejected')) return;
      try {
        logger.error('LearnLoop forced resource close failed', {
          incidentCode: 'SERVER_FORCE_CLOSE_FAILED',
        });
      } catch {
        // Preserve shutdown failure handling if logging itself fails.
      }
    });
  }

  function shutdown() {
    if (!shutdownPromise) {
      ready = false;
      shutdownPromise = new Promise((resolve, reject) => {
        let settled = false;
        let deadlineTimer;
        const settle = (fn, value) => {
          if (settled) return;
          settled = true;
          clearTimer(deadlineTimer);
          fn(value);
        };
        deadlineTimer = setTimer(() => {
          forceClose();
          try {
            logger.error('LearnLoop shutdown deadline exceeded; force-close initiated', {
              incidentCode: 'SERVER_SHUTDOWN_DEADLINE_EXCEEDED',
              deadlineMs: shutdownDeadlineMs,
            });
          } catch {
            // Do not leak internal errors or block the bounded shutdown result.
          }
          const error = new Error('LearnLoop shutdown deadline exceeded');
          error.code = 'SERVER_SHUTDOWN_DEADLINE_EXCEEDED';
          settle(reject, error);
        }, shutdownDeadlineMs);
        const drainServer = () => new Promise((resolveDrain, rejectDrain) => {
          if (!server.listening) {
            resolveDrain();
            return;
          }
          server.close((error) => (error ? rejectDrain(error) : resolveDrain()));
        });

        void (async () => {
          await drainServer();
          await runHooks(cleanupHooks);
          settle(resolve);
        })().catch((error) => {
          forceClose();
          settle(reject, error);
        });
      });
    }
    return shutdownPromise;
  }

  return Object.freeze({ config, logger, logFormat, app, server, shutdown, isReady: () => ready, startMailDispatch: orgAssignmentRuntime.startMailDispatch });
}

export async function startHttpServer({
  rawEnv = process.env,
  registerRoutes,
  mailer = null,
  checkDatabase,
  now = () => new Date(),
  accountClosureParticipants = [],
  listenPort = undefined,
  closeResources,
  forceCloseResources,
  shutdownDeadlineMs,
  setTimer,
  clearTimer,
} = {}) {
  const runtime = createServerRuntime({
    rawEnv,
    registerRoutes,
    mailer,
    checkDatabase,
    now,
    accountClosureParticipants,
    closeResources,
    forceCloseResources,
    shutdownDeadlineMs,
    setTimer,
    clearTimer,
  });
  await runtime.startMailDispatch();
  const targetPort = listenPort ?? runtime.config.PORT;
  await new Promise((resolve, reject) => {
    runtime.server.once('error', reject);
    runtime.server.listen(targetPort, runtime.config.HOST, () => {
      runtime.server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = runtime.server.address();
  // Pretty (development) output reports startup once, through the CLI "Ready" line.
  const logListening = runtime.logFormat === 'pretty' ? runtime.logger.debug : runtime.logger.info;
  logListening('LearnLoop foundation HTTP server listening', {
    host: runtime.config.HOST,
    port: typeof addr === 'object' && addr ? addr.port : targetPort,
    appEnv: runtime.config.APP_ENV,
    jsonBodyLimitBytes: runtime.config.JSON_BODY_LIMIT_BYTES,
  });

  return runtime;
}

export function bindGracefulShutdownSignals(runtime, processLike = process) {
  let shutdownRequested = false;
  const requestShutdown = (signal) => {
    if (shutdownRequested) return;
    shutdownRequested = true;
    runtime.logger.info('LearnLoop server graceful shutdown requested', { signal });
    void runtime.shutdown().then(
      () => runtime.logger.info('LearnLoop server graceful shutdown completed', { signal }),
      () => {
        runtime.logger.error('LearnLoop server graceful shutdown failed', {
          incidentCode: 'SERVER_SHUTDOWN_FAILED',
        });
        processLike.exitCode = 1;
      },
    );
  };

  processLike.once('SIGINT', requestShutdown.bind(null, 'SIGINT'));
  processLike.once('SIGTERM', requestShutdown.bind(null, 'SIGTERM'));
}

const isCliEntrypoint =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCliEntrypoint) {
  // Inside the async chain so an unreadable env file reaches the same failure report.
  Promise.resolve().then(() => {
    loadEnvFiles('development');
    return startHttpServer();
  }).then((runtime) => {
    bindGracefulShutdownSignals(runtime);
    const addr = runtime.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : runtime.config.PORT;
    if (runtime.logFormat === 'pretty') {
      // Printed regardless of LOG_LEVEL.
      createLogger({ format: 'pretty' }).info(`LearnLoop Backend ready at http://${runtime.config.HOST}:${port}`, {
        health: '/api/v1/healthz',
        env: runtime.config.APP_ENV,
        dataMode: runtime.config.DATA_MODE,
        db: `${runtime.config.MYSQL_HOST}:${runtime.config.MYSQL_PORT}/${runtime.config.MYSQL_DATABASE}`,
        envFiles: describeEnvFiles('development').present.map((file) => file.label).join(', ') || 'none',
      });
    } else if (runtime.config.APP_ENV === 'development' || runtime.config.APP_ENV === 'test') {
      process.stdout.write(
        `[LearnLoop Backend] Ready at http://${runtime.config.HOST}:${port} ` +
        `(health: /api/v1/healthz | env: ${runtime.config.APP_ENV} | dataMode: ${runtime.config.DATA_MODE} | ` +
        `db: ${runtime.config.MYSQL_HOST}:${runtime.config.MYSQL_PORT}/${runtime.config.MYSQL_DATABASE})\n`,
      );
    }
  }).catch((err) => {
    const safeLogger = createLogger({ level: 'error', format: resolveLogFormat(process.env) });
    try {
      safeLogger.error('LearnLoop backend server failed to start', {
        incidentCode: err?.code || 'SERVER_STARTUP_FAILED',
      });
    } catch {
      // Preserve process failure status if logging is unavailable.
    }
    if (err?.code === 'ENV_VALIDATION_FAILED' && Array.isArray(err.issues)) {
      process.stderr.write('[LearnLoop Backend] Missing or invalid environment configuration.\n');
      process.stderr.write('Copy backend/.env.example to backend/.env (or root .env) and fix:\n');
      for (const issue of err.issues) {
        process.stderr.write(`  - ${issue.field}: ${issue.message}\n`);
      }
      const envFiles = describeEnvFiles('development');
      const labels = (files) => files.map((file) => file.label).join(', ') || 'none';
      process.stderr.write(`Env files found: ${labels(envFiles.present)}; not found: ${labels(envFiles.missing)}\n`);
    } else if (err?.code === 'EADDRINUSE') {
      process.stderr.write('[LearnLoop Backend] Port is already in use. Stop the existing process or update PORT in .env.\n');
    } else if (err?.message && process.env.NODE_ENV !== 'production') {
      process.stderr.write(`[LearnLoop Backend] Startup error (${err.code || 'ERROR'}): ${err.message}\n`);
    }
    process.exitCode = 1;
  });
}
