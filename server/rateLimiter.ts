/**
 * SAHACHARA OPS — LAYERED NAT-SAFE RATE LIMITING SECURITY MIDDLEWARE
 *
 * Architecture:
 * - Render proxy alignment: relies on `app.set('trust proxy', 1)` in server.ts.
 * - Unauthenticated requests: strict IP-based limits (login/activate: 10/15m, unauth API: 120/1m).
 * - Authenticated requests (post-authenticateContext): keyed by verified `user:${req.userId}`
 *   so 25 staff workstations behind 1 clinic NAT IP do not exhaust each other's allowances,
 *   while 1 abusive user (even across multiple sessions) is isolated and throttled.
 * - Clinic-wide NAT safety ceiling: 5,000 req/min per IP for verified-token traffic.
 */

import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { Request, Response } from 'express';
import { AuthenticatedRequest, verifySessionToken } from './rbacMiddleware.ts';

function shouldSkip(req: Request): boolean {
  const isTestOrCI = process.env.NODE_ENV === 'test' || process.env.CI === 'true';
  if (isTestOrCI && process.env.ENABLE_RATE_LIMIT_TESTS !== 'true') {
    return true;
  }
  return req.path === '/health' || req.path === '/health/ready';
}

function getTrustedIp(req: Request): string {
  const rawIp = req.ip || req.socket?.remoteAddress || '0.0.0.0';
  return ipKeyGenerator(rawIp);
}

function getVerifiedUserOrIpKey(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (authReq.userId) {
    return `user:${authReq.userId}`;
  }
  return `ip:${getTrustedIp(req)}`;
}

function createRateLimitHandler(message: string, defaultRetrySeconds: number) {
  return (req: Request, res: Response) => {
    const resetTime = (req as any).rateLimit?.resetTime as Date | undefined;
    const retryAfterSec = resetTime
      ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
      : defaultRetrySeconds;
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      success: false,
      error: 'TooManyRequests',
      code: 'RATE_LIMIT_EXCEEDED',
      retryAfterSeconds: retryAfterSec,
      message
    });
  };
}

/**
 * 1. SPA Fallback Limiter
 */
export const spaFallbackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `spa:${getTrustedIp(req)}`,
  skip: (req) => shouldSkip(req),
  handler: createRateLimitHandler('Too many navigation requests from this IP. Please try again later.', 900)
});

/**
 * 2. Pre-Authentication Global API Limiter
 * - Unauthenticated / invalid-token traffic: strict 120 req/min per IP.
 * - Verified-token traffic: generous 5,000 req/min clinic-wide NAT ceiling per IP
 *   (fine-grained per-user enforcement runs in authenticatedUserLimiter after authenticateContext).
 */
export const apiGlobalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: (req: Request) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const check = verifySessionToken(authHeader.slice(7).trim());
      if (check.valid && check.payload?.userId) {
        return 5000;
      }
    }
    return 120;
  },
  keyGenerator: (req: Request) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const check = verifySessionToken(authHeader.slice(7).trim());
      if (check.valid && check.payload?.userId) {
        return `nat:${getTrustedIp(req)}`;
      }
    }
    return `unauth:${getTrustedIp(req)}`;
  },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req: Request) => shouldSkip(req),
  handler: createRateLimitHandler('API rate limit exceeded. Please throttle client requests.', 60)
});

/**
 * 2b. Revoked / Invalid Session IP Limiter (mounted AFTER authenticateContext)
 * Ensures expired, revoked, or otherwise rejected (HTTP 401) tokens cannot bypass
 * per-IP abuse protection even when their HMAC signature is valid.
 */
export const failedAuthIpLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  keyGenerator: (req) => `auth-fail:${getTrustedIp(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req: Request, res: Response) => res.statusCode !== 401,
  skip: (req: Request) => shouldSkip(req),
  handler: createRateLimitHandler('Too many rejected or revoked session attempts from this IP.', 60)
});

/**
 * 2c. Per-User Authenticated API Limiter (mounted AFTER authenticateContext)
 * Prevents a single abusive user (even across multiple sessions) from monopolizing clinic resources,
 * without penalizing other staff sharing the same clinic NAT IP.
 */
export const authenticatedUserLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  keyGenerator: (req) => getVerifiedUserOrIpKey(req),
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req: Request) => shouldSkip(req) || req.path === '/sync/versions',
  handler: createRateLimitHandler('Per-user API request rate limit exceeded. Please wait briefly.', 60)
});

/**
 * 2c. Dedicated Synchronization Polling Limiter (mounted on /api/sync/versions)
 * Keyed by verified userId: 120 req/min per user (2 req/sec; 6x headroom over 3s polling).
 */
export const syncPollingLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  keyGenerator: (req) => `sync:${getVerifiedUserOrIpKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => shouldSkip(req),
  handler: createRateLimitHandler('Synchronization polling rate limit exceeded. Backing off automatically.', 60)
});

/**
 * 2d. Expensive Reports & Exports Limiter
 * Keyed by verified userId: 60 req per 15 minutes.
 */
export const reportExportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => `export:${getVerifiedUserOrIpKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => shouldSkip(req),
  handler: createRateLimitHandler('Report/export rate limit exceeded. Please wait before generating additional exports.', 900)
});

/**
 * 3. Authentication Login & Activation Limiter (strict IP brute-force protection)
 */
export const authLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => `auth:${getTrustedIp(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => shouldSkip(req),
  handler: createRateLimitHandler('Too many login attempts. Please wait 15 minutes before retrying.', 900)
});

/**
 * 4. Staff Therapy Authorization Read Limiter
 */
export const therapyAuthReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  keyGenerator: (req) => `therapy-read:${getVerifiedUserOrIpKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => shouldSkip(req),
  handler: createRateLimitHandler('Staff authorization query rate limit exceeded.', 900)
});

/**
 * 5. Staff Therapy Authorization Mutation Limiter
 */
export const therapyAuthMutateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: (req) => `therapy-mutate:${getVerifiedUserOrIpKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => shouldSkip(req),
  handler: createRateLimitHandler('Staff authorization mutation rate limit exceeded.', 900)
});
