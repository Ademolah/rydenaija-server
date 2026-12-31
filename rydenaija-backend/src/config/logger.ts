import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-paystack-signature"]',
      'req.headers["webhook-signature"]',
      'req.headers["webhook-id"]',
      'err.config.headers.authorization',
      'err.config.headers.Authorization',
      '*.password',
      '*.*.password',
      '*.token',
      '*.*.token',
      '*.accessToken',
      '*.refreshToken',
      '*.rawBody',
      '*.nin',
      '*.*.nin',
      '*.nin_hash',
      '*.bvn',
      '*.pickup_pin',
      '*.dropoff_pin',
      '*.license_number',
      '*.lasdri_card_number',
      '*.lassra_id',
      '*.guarantor_1_phone',
      '*.guarantor_2_phone',
      '*.payout_account_number',
      '*.payout_recipient_code',
      '*.dva_account_number',
      '*.account_number',
      '*.email',
      '*.phone_number',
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
