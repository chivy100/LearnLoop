import { startHttpServer, bindGracefulShutdownSignals } from '../server.js';
import { createLogger } from '../infra/logger.js';
import { loadEnvFiles } from '../config/env-files.js';

/**
 * Cross-platform Production launcher (Windows PowerShell, CMD, macOS, Linux).
 * Enforces NODE_ENV=production without POSIX shell syntax and never runs migrations or seeds.
 */
// Both production env files are optional: the platform may inject variables directly.
loadEnvFiles('production');
process.env.NODE_ENV = 'production';
if (!process.env.APP_ENV) {
  process.env.APP_ENV = 'production';
}

if (process.env.APP_ENV !== 'production' && process.env.APP_ENV !== 'staging') {
  process.stderr.write(
    `[STARTUP ERROR] start:prod requires APP_ENV="production" or "staging" (received: ${process.env.APP_ENV}).\n`,
  );
  process.exitCode = 1;
} else {
  startHttpServer()
    .then((runtime) => bindGracefulShutdownSignals(runtime))
    .catch((err) => {
      const safeLogger = createLogger({ level: 'error' });
      try {
        safeLogger.error('LearnLoop production server failed to start', {
          incidentCode: err?.code || 'SERVER_STARTUP_FAILED',
        });
      } catch {
        // Preserve exit status if logger fails.
      }
      if (err?.code === 'ENV_VALIDATION_FAILED' && Array.isArray(err.issues)) {
        process.stderr.write('[PRODUCTION ENV VALIDATION FAILED]\n');
        for (const issue of err.issues) {
          process.stderr.write(`  - ${issue.field}: ${issue.message}\n`);
        }
      } else if (err?.message) {
        process.stderr.write(`[PRODUCTION STARTUP BLOCKED] ${err.message}\n`);
      }
      process.exitCode = 1;
    });
}
