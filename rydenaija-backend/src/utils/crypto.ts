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

/**
 * Generates a Paystack-safe unique reference (lowercase alphanumeric + underscore, <= 50 chars).
 */
export const generatePaymentReference = (
  prefix: 'pay' | 'wd' | 'ref' | 'topup'
): string => {
  return `sdl_${prefix}_${crypto.randomBytes(12).toString('hex')}`;
};

/**
 * Generates a deterministic Paystack-safe reference from (userId, idempotencyKey).
 */
export const generateDeterministicReference = (
  prefix: 'wd' | 'ref',
  scope: string,
  idempotencyKey: string
): string => {
  const digest = crypto
    .createHash('sha256')
    .update(`${scope}:${idempotencyKey.trim()}`)
    .digest('hex')
    .slice(0, 24);
  return `sdl_${prefix}_${digest}`;
};

const NAME_NOISE_TOKENS = new Set([
  'MR',
  'MRS',
  'MISS',
  'MS',
  'DR',
  'CHIEF',
  'ALHAJI',
  'ALHAJA',
  'ENGR',
  'PASTOR',
  'REV',
  'HON',
]);

function normalizeNameTokens(raw: string): string[] {
  return raw
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !NAME_NOISE_TOKENS.has(token));
}

/**
 * Compares a rider's NIN legal name against the resolved NUBAN account name.
 * Handles reversed order and middle names while requiring full-token matches.
 */
export const computeNameMatchStatus = (
  legalName: string,
  bankAccountName: string
): 'MATCHED' | 'MISMATCH_REVIEW' => {
  const legalTokens = [...new Set(normalizeNameTokens(legalName))];
  const bankSet = new Set(normalizeNameTokens(bankAccountName));

  if (legalTokens.length === 0 || bankSet.size === 0) {
    return 'MISMATCH_REVIEW';
  }

  const matches = legalTokens.filter((token) => bankSet.has(token)).length;
  const required = Math.min(2, legalTokens.length);
  return matches >= required ? 'MATCHED' : 'MISMATCH_REVIEW';
};