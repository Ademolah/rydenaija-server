import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-paystack-signature"]',
      '*.password',
      '*.token',
      '*.accessToken',
      '*.refreshToken',
      '*.nin',
      '*.nin_hash',
      '*.bvn',
      '*.pickup_pin',
      '*.dropoff_pin',
    ],
    censor: '[REDACTED]',
  },
  transport:
    env.NODE_ENV !== 'production'
      ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        }
      : undefined,
});