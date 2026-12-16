import crypto from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Generates a salted SHA-256 hash for Nigerian NIN deduplication without storing raw PII.
 */
export const hashNin = (nin: string): string => {
  return crypto
    .createHmac('sha256', env.NIN_HASH_PEPPER)
    .update(nin.trim())
    .digest('hex');
};

/**
 * Constant-time HMAC-SHA512 verification for Paystack webhooks.
 */
export const verifyPaystackSignature = (
  rawBody: Buffer | string,
  signatureHeader: string | undefined
): boolean => {
  if (!signatureHeader) return false;

  const computedHash = crypto
    .createHmac('sha512', env.PAYSTACK_SECRET_KEY)
    .update(rawBody)
    .digest('hex');

  const computedBuffer = Buffer.from(computedHash, 'utf8');
  const receivedBuffer = Buffer.from(signatureHeader, 'utf8');

  if (computedBuffer.length !== receivedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(computedBuffer, receivedBuffer);
};

/**
 * Generates a cryptographically random 4-digit numeric PIN (e.g. '4829').
 */
export const generateFourDigitPin = (): string => {
  return crypto.randomInt(1000, 10000).toString();
};

/**
 * Generates a human-friendly delivery tracking code (e.g. 'RYD-849201').
 */
export const generateTrackingCode = (): string => {
  const num = crypto.randomInt(100000, 999999);
  return `RYD-${num}`;
};

/**
 * Generates a high-entropy URL-safe token for no-app WhatsApp recipient live tracking.
 */
export const generateLiveTrackingToken = (): string => {
  return crypto.randomBytes(32).toString('hex');
};