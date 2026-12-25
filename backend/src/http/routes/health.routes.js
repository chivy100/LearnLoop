import express from 'express';
import { sendSuccess } from '../error-envelope.js';

/**
 * Build pure health handler without any database connection, internal stack, or version leak.
 */
export function createHealthController({
  now = () => new Date(), getReadiness = () => true, checkDatabase, databaseTimeoutMs = 2000,
} = {}) {
  // Bounded, so a hung database cannot hang the probe; the reason is never disclosed.
  async function databaseAnswers() {
    if (!checkDatabase) return true;
    let timer;
    try {
      await Promise.race([
        checkDatabase(),
        new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('timeout')), databaseTimeoutMs); }),
      ]);
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    getHealth(req, res) {
      return sendSuccess(res, {
        statusCode: 200,
        data: { status: 'ok' },
        requestId: req.requestId,
        now,
      });
    },
    async getReadiness(req, res) {
      const running = Boolean(getReadiness());
      const ready = running && await databaseAnswers();
      const status = ready ? 'ready' : (running ? 'database_unavailable' : 'shutting_down');
      return sendSuccess(res, {
        statusCode: ready ? 200 : 503,
        data: { status },
        requestId: req.requestId,
        now,
      });
    },
  };
}

/**
 * Create Express router for /healthz following Routes -> Controllers layering.
 */
export function createHealthRouter(deps = {}) {
  const router = express.Router();
  const controller = createHealthController(deps);
  router.get('/healthz', controller.getHealth);
  router.get('/readyz', controller.getReadiness);
  return router;
}
