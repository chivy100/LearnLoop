import { randomUUID } from 'node:crypto';

const SAFE_CORRELATION_HEADER_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;

function extractSafeClientCorrelationId(headerValue) {
  if (typeof headerValue !== 'string') return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed || !SAFE_CORRELATION_HEADER_REGEX.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Create request ID middleware enforcing CHAR(36) server-generated UUIDs.
 * When TRUST_PROXY is false (default), inbound X-Request-Id NEVER overrides server req.requestId;
 * any valid inbound correlation value is kept strictly in a separate req.clientCorrelationId field.
 */
export function createRequestIdMiddleware({ trustProxy = false } = {}) {
  return function requestIdHandler(req, res, next) {
    const serverRequestId = randomUUID();
    req.requestId = serverRequestId;

    const effectiveTrustProxy =
      typeof req.app?.get === 'function' ? Boolean(req.app.get('trust proxy')) : Boolean(trustProxy);

    if (!effectiveTrustProxy) {
      const correlation = extractSafeClientCorrelationId(req.headers?.['x-request-id']);
      if (correlation) {
        req.clientCorrelationId = correlation;
      }
    } else {
      const correlation = extractSafeClientCorrelationId(req.headers?.['x-request-id']);
      if (correlation) {
        req.clientCorrelationId = correlation;
      }
    }

    res.setHeader('X-Request-Id', serverRequestId);
    next();
  };
}

export const requestIdMiddleware = createRequestIdMiddleware({ trustProxy: false });
