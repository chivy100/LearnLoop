import helmet from 'helmet';

/**
 * Security response headers middleware powered by helmet@9.0.0.
 * - Strict CSP baseline (zero inline scripts/objects/frames)
 * - Disables HSTS on HTTP localhost dev/test; enables strict TLS transport headers in staging/production
 */
export function createSecurityHeadersMiddleware({ appEnv = 'development' } = {}) {
  const isHttpsDeployment = appEnv === 'staging' || appEnv === 'production';

  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        scriptSrc: ["'self'"],
      },
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: isHttpsDeployment ? { maxAge: 31536000, includeSubDomains: true } : false,
    crossOriginEmbedderPolicy: false,
  });
}
