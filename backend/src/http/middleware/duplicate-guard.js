import { createHash } from 'node:crypto';

// A double click or a resent request must not create two records. An identical create from the same
// person within the window is answered with the first response instead of being run again.
// In memory, so it covers a single API process, like the rate limiter. Run it after authentication
// and body parsing; failed attempts are not remembered, so they can be retried at once.
export function createDuplicateSubmissionGuard({ windowMs = 5000, maxEntries = 10_000, now = () => Date.now() } = {}) {
  const recent = new Map();

  return async function duplicateSubmissionGuard(req, res, next) {
    const userId = req.auth?.userId;
    if (!userId) return next();
    const key = createHash('sha256')
      .update(JSON.stringify([String(userId), req.method, req.originalUrl, req.body ?? null]))
      .digest('base64');

    const held = recent.get(key);
    if (held && (held.expiresAt === null || held.expiresAt > now())) {
      const first = await held.result;
      if (!first) return duplicateSubmissionGuard(req, res, next);
      return res.status(first.status).json({ ...first.body, meta: { ...first.body?.meta, requestId: req.requestId } });
    }

    let settle;
    const entry = { expiresAt: null, result: new Promise((resolve) => { settle = resolve; }) };
    recent.delete(key);
    if (recent.size >= maxEntries) recent.delete(recent.keys().next().value);
    recent.set(key, entry);

    let done = false;
    const finish = (outcome) => {
      if (done) return;
      done = true;
      if (outcome) entry.expiresAt = now() + windowMs;
      else if (recent.get(key) === entry) recent.delete(key);
      settle(outcome);
    };
    const json = res.json.bind(res);
    res.json = (body) => {
      finish(res.statusCode < 300 ? { status: res.statusCode, body } : null);
      return json(body);
    };
    res.on('close', () => finish(null));
    return next();
  };
}
