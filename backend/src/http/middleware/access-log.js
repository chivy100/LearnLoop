/**
 * One line per finished (or aborted) request. URL, path, query string, headers, cookies, bodies
 * and user details are never logged because they can carry tokens, IDs or PII; use requestId to
 * correlate a line with a response.
 */
export function createAccessLogMiddleware({ logger, now = () => process.hrtime.bigint() }) {
  return function accessLog(req, res, next) {
    const startedAt = now();
    const { method } = req;

    res.once('close', () => {
      const durationMs = Number(now() - startedAt) / 1e6;
      const aborted = !res.writableFinished;
      const status = res.statusCode;
      let level = 'info';
      if (status >= 500) level = 'error';
      else if (status >= 400 || aborted) level = 'warn';

      try {
        logger[level](`${method} ${status} ${durationMs.toFixed(1)}ms`, {
          requestId: req.requestId,
          ...(aborted ? { aborted: true } : {}),
        });
      } catch {
        // Logging must never affect the request.
      }
    });
    next();
  };
}
