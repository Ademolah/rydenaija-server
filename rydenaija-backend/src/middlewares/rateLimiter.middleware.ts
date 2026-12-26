import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { redis } from '../config/redis.js';

const createRedisStore = (prefix: string) =>
  new RedisStore({
    prefix,
    sendCommand: (...args: string[]) =>
      redis.call(args[0], ...args.slice(1)) as Promise<never>,
  });

/**
 * General API rate limiter: 120 requests per minute per IP.
 */
export const globalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRedisStore('rl:global:'),
  message: {
    status: 'error',
    code: 'RATE_LIMITED',
    message: 'Too many requests. Please slow down and try again shortly.',
  },
});

export const chatMessageLimiter = rateLimit({
  windowMs: 10 * 1000,
  max: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRedisStore('rl:chat:'),
  keyGenerator: (req) => req.user?.id ?? 'anonymous',
  message: {
    status: 'error',
    code: 'CHAT_RATE_LIMITED',
    message: 'You are sending messages too quickly. Please wait a few seconds.',
  },
});

/**
 * Strict limiter for OTP & KYC verification endpoints: 5 requests per 10 minutes.
 */
export const authStrictLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRedisStore('rl:auth:'),
  message: {
    status: 'error',
    code: 'AUTH_RATE_LIMITED',
    message: 'Too many authentication attempts. Please wait 10 minutes before retrying.',
  },
});

/**
 * Strict limiter for wallet withdrawals & FairBand bid submissions: 15 per minute.
 */
export const financialActionLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRedisStore('rl:fin:'),
  message: {
    status: 'error',
    code: 'ACTION_RATE_LIMITED',
    message: 'Too many financial or bidding requests in a short window.',
  },
});