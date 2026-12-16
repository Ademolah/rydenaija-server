import Redis from 'ioredis';
import Redlock from 'redlock'
import { env } from './env.js';
import { logger } from './logger.js';

export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  retryStrategy(times) {
    const delay = Math.min(times * 100, 3000);
    return delay;
  },
});

redis.on('connect', () => {
  logger.info('Redis connected');
});

redis.on('error', (err) => {
  logger.error({ err }, 'Redis connection error');
});

/**
 * Distributed lock manager for atomic 15-second FairBand bid acceptance
 * and Pay-on-Delivery (PoD) escrow state transitions.
 */
export const redlock = new Redlock([redis], {
  driftFactor: 0.01,
  retryCount: 3,
  retryDelay: 150,
  retryJitter: 50,
  automaticExtensionThreshold: 500,
});

redlock.on('error', (error) => {
  logger.warn({ error }, 'Redlock contention warning');
});