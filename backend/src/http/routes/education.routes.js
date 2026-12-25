import express from 'express';
import {
  AppError,
  requireJsonContentType,
  sendSuccess,
} from '../error-envelope.js';
import { registerEducationRoutes } from './education.route-handlers.js';

/**
 * Express router for Education Intelligence endpoints mounted under `/api/v1/orgs`.
 * Delegates route registrations to the pure-Node `education.route-handlers.js` module.
 * Optional `hierarchyService` mounts CRUD routes; optional `rl4IpLimiter`/`rl4UserLimiter`
 * apply RL-4 strictly to `GET /:orgId/education/reports` and `GET /:orgId/education/topics`.
 */
export function createEducationRouter({
  analyticsService,
  proposalsService,
  yswdService,
  hierarchyService = null,
  authenticateMiddleware,
  rateLimiter = null,
  rl4IpLimiter = null,
  rl4UserLimiter = null,
  now = () => new Date(),
} = {}) {
  const router = express.Router();
  return registerEducationRoutes(router, {
    analyticsService,
    proposalsService,
    yswdService,
    hierarchyService,
    authenticateMiddleware,
    requireJsonContentType,
    sendSuccess,
    AppError,
    rateLimiter,
    rl4IpLimiter,
    rl4UserLimiter,
    now,
  });
}
