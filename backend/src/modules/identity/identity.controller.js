import { AppError } from '../../shared/errors/app-error.js';
import { sendSuccess } from '../../http/error-handler.js';
import {
  clearRefreshCookie,
  extractRefreshTokenFromCookieHeader,
  setRefreshCookie,
} from '../../http/security/refresh-cookie.js';
import { accountCloseBodySchema } from './auth.schemas.js';

export function createIdentityController({
  config,
  authService,
  now = () => new Date(),
} = {}) {
  const cookieSecure = Boolean(config.COOKIE_SECURE);

  return Object.freeze({
    async register(req, res) {
      const data = await authService.register({
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: 201,
        data,
        requestId: req.requestId,
        now,
      });
    },

    async verifyEmail(req, res) {
      const data = await authService.verifyEmail({
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: 200,
        data,
        requestId: req.requestId,
        now,
      });
    },

    async resendEmailVerification(req, res) {
      const data = await authService.resendEmailVerification({
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: 202,
        data,
        requestId: req.requestId,
        now,
      });
    },

    async login(req, res) {
      const { responseBody, refreshCookie } = await authService.login({
        payload: req.body,
        userAgent: req.headers?.['user-agent'],
        ip: req.ip || req.socket?.remoteAddress,
        requestId: req.requestId,
      });
      setRefreshCookie(res, {
        rawRefreshToken: refreshCookie.rawRefreshToken,
        secure: cookieSecure,
        maxAgeMs: refreshCookie.maxAgeMs,
      });
      return sendSuccess(res, {
        statusCode: 200,
        data: responseBody,
        requestId: req.requestId,
        now,
      });
    },

    async refresh(req, res) {
      const rawRefreshToken = extractRefreshTokenFromCookieHeader(req.headers?.cookie);
      try {
        const { responseBody, refreshCookie } = await authService.refresh({
          rawRefreshToken,
          userAgent: req.headers?.['user-agent'],
          ip: req.ip || req.socket?.remoteAddress,
          requestId: req.requestId,
        });
        setRefreshCookie(res, {
          rawRefreshToken: refreshCookie.rawRefreshToken,
          secure: cookieSecure,
          maxAgeMs: refreshCookie.maxAgeMs,
        });
        return sendSuccess(res, {
          statusCode: 200,
          data: responseBody,
          requestId: req.requestId,
          now,
        });
      } catch (err) {
        if (err?.clearRefreshCookie) {
          clearRefreshCookie(res, { secure: cookieSecure });
        }
        throw err;
      }
    },

    async logout(req, res) {
      const rawRefreshToken = extractRefreshTokenFromCookieHeader(req.headers?.cookie);
      const data = await authService.logout({
        rawRefreshToken,
        requestId: req.requestId,
      });
      clearRefreshCookie(res, { secure: cookieSecure });
      return sendSuccess(res, {
        statusCode: 200,
        data,
        requestId: req.requestId,
        now,
      });
    },

    async logoutAll(req, res) {
      const rawRefreshToken = extractRefreshTokenFromCookieHeader(req.headers?.cookie);
      const data = await authService.logoutAll({
        authContext: req.auth,
        rawRefreshToken,
        requestId: req.requestId,
      });
      clearRefreshCookie(res, { secure: cookieSecure });
      return sendSuccess(res, {
        statusCode: 200,
        data,
        requestId: req.requestId,
        now,
      });
    },

    async requestPasswordReset(req, res) {
      const data = await authService.requestPasswordReset({
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: 202,
        data,
        requestId: req.requestId,
        now,
      });
    },

    async confirmPasswordReset(req, res) {
      const data = await authService.confirmPasswordReset({
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: 200,
        data,
        requestId: req.requestId,
        now,
      });
    },

    async getMyContexts(req, res) {
      const data = await authService.getMyContexts({ authContext: req.auth });
      return sendSuccess(res, {
        statusCode: 200,
        data,
        requestId: req.requestId,
        now,
      });
    },
  });
}

export function createAccountOwnerController({
  accountLifecycleService,
  authService = null,
  cookieSecure = false,
  now = () => new Date(),
} = {}) {
  return Object.freeze({
    async previewSelfDelete(req, res) {
      return sendSuccess(res, { statusCode: 200, data: await accountLifecycleService.previewClosure({ authContext: req.auth }), requestId: req.requestId, now });
    },

    async changePassword(req, res) {
      const { responseBody, refreshCookie } = await authService.changePassword({
        authContext: req.auth,
        payload: req.body,
        userAgent: req.headers?.['user-agent'],
        ip: req.ip || req.socket?.remoteAddress,
        requestId: req.requestId,
      });
      setRefreshCookie(res, { ...refreshCookie, secure: cookieSecure });
      return sendSuccess(res, { statusCode: 200, data: responseBody, requestId: req.requestId, now });
    },

    async requestSelfDelete(req, res) {
      const parsed = accountCloseBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError({
          statusCode: 422,
          code: 'VALIDATION_ERROR',
          message: 'Validation failed for request payload',
          details: parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            issue: issue.code,
            message: issue.message,
          })),
        });
      }
      const result = await accountLifecycleService.selfDelete({
        authContext: req.auth,
        ...parsed.data,
        requestId: req.requestId,
      });
      clearRefreshCookie(res, { secure: cookieSecure });
      return sendSuccess(res, {
        statusCode: 200,
        data: result.data,
        requestId: req.requestId,
        now,
      });
    },
  });
}
