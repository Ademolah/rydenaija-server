import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { redis } from '../config/redis.js';

const createRedisStore = (prefix: string) =>
  new RedisStore({
    prefix,
    sendCommand: (...args: string[]) =>
      redis.call(args[0], ...args.slice(1)) as Promise<never>,
  });

const normalizeIpv6Prefix = (raw: string): string => {
  const withoutZone = raw.split('%')[0] ?? raw;
  const halves = withoutZone.split('::');
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length > 1 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = Math.max(0, 8 - left.length - right.length);
  const full = halves.length > 1 ? [...left, ...Array(missing).fill('0'), ...right] : left;
  return full
    .slice(0, 4)
    .map((group) => group.padStart(4, '0'))
    .join(':');
};

const normalizeIpKey = (rawIp?: string): string => {
  const ip = (rawIp ?? '').trim().toLowerCase();
  if (!ip) return 'unknown';

  const mappedIpv4 = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedIpv4?.[1]) return mappedIpv4[1];

  if (ip.includes(':')) {
    return normalizeIpv6Prefix(ip);
  }
  return ip;
};

export const globalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRedisStore('rl:global:'),
  keyGenerator: (req) => `ip:${normalizeIpKey(req.ip)}`,
  message: {
    status: 'error',
    code: 'RATE_LIMITED',
    message: 'Too many requests. Please slow down and try again shortly.',
  },
});

export const publicTrackingLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRedisStore('rl:track:'),
  keyGenerator: (req) => `ip:${normalizeIpKey(req.ip)}`,
  message: {
    status: 'error',
    code: 'TRACK_RATE_LIMITED',
    message: 'Too many tracking lookups. Please try again in a minute.',
  },
});

export const publicPlacesLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRedisStore('rl:places:'),
  keyGenerator: (req) => `ip:${normalizeIpKey(req.ip)}`,
  message: {
    status: 'error',
    code: 'PLACES_RATE_LIMITED',
    message: 'Too many place lookups. Please slow down and try again shortly.',
  },
});

export const chatMessageLimiter = rateLimit({
  windowMs: 10 * 1000,
  max: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRedisStore('rl:chat:'),
  keyGenerator: (req) => (req.user?.id ? `u:${req.user.id}` : `ip:${normalizeIpKey(req.ip)}`),
  message: {
    status: 'error',
    code: 'CHAT_RATE_LIMITED',
    message: 'You are sending messages too quickly. Please wait a few seconds.',
  },
});

export const authStrictLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRedisStore('rl:auth:'),
  keyGenerator: (req) => (req.user?.id ? `u:${req.user.id}` : `ip:${normalizeIpKey(req.ip)}`),
  message: {
    status: 'error',
    code: 'AUTH_RATE_LIMITED',
    message: 'Too many authentication attempts. Please wait 10 minutes before retrying.',
  },
});

export const financialActionLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRedisStore('rl:fin:'),
  keyGenerator: (req) => (req.user?.id ? `u:${req.user.id}` : `ip:${normalizeIpKey(req.ip)}`),
  message: {
    status: 'error',
    code: 'ACTION_RATE_LIMITED',
    message: 'Too many financial or bidding requests in a short window.',
  },
});
