import axios from 'axios';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';

export interface DojahNinEntity {
  first_name?: string;
  last_name?: string;
  middle_name?: string | null;
  gender?: string | null;
  photo?: string | null;
  date_of_birth?: string | null;
  phone_number?: string | null;
  employment_status?: string | null;
  marital_status?: string | null;
}

interface DojahNinApiResponse {
  entity?: DojahNinEntity | null;
  reference_id?: string;
  error?: string;
  message?: string;
}

export interface VerifiedNinMetadata {
  gender: string | null;
  dateOfBirth: string | null;
  phoneNumber: string | null;
  employmentStatus: string | null;
  maritalStatus: string | null;
  hasPhoto: boolean;
}

export interface IdentityVerificationResult {
  verified: boolean;
  firstNameMatch: boolean;
  lastNameMatch: boolean;
  fullNameMatch: boolean;
  providerReference: string;
  nimc?: VerifiedNinMetadata;
}

const DOJAH_BASE_URL = 'https://api.dojah.io';
const DOJAH_TIMEOUT_MS = 15_000;

function normalizeName(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getDojahHeaders(): { AppId: string; Authorization: string; Accept: string } | null {
  const appId = env.DOJAH_APP_ID?.trim() ?? '';
  const secretKey = env.DOJAH_SECRET_KEY?.trim() ?? '';

  if (!appId || !secretKey) {
    if (env.NODE_ENV === 'production') {
      throw new AppError(
        'KYC provider credentials missing in production',
        500,
        'KYC_CONFIG_ERROR'
      );
    }
    return null;
  }

  if (/^Bearer\s+/i.test(secretKey)) {
    logger.warn(
      'DOJAH_SECRET_KEY contains a "Bearer " prefix; Dojah expects the raw secret key in Authorization.'
    );
  }

  return {
    AppId: appId,
    Authorization: secretKey,
    Accept: 'application/json',
  };
}

function extractSafeErrorMeta(err: unknown): {
  status?: number;
  upstreamMessage?: string;
} {
  if (!axios.isAxiosError(err)) {
    return {
      upstreamMessage: err instanceof Error ? err.message : 'Unknown gateway error',
    };
  }

  const data = err.response?.data as { error?: unknown; message?: unknown } | undefined;
  const rawMessage =
    typeof data?.error === 'string'
      ? data.error
      : typeof data?.message === 'string'
        ? data.message
        : err.message;

  // Never log err.config (contains Authorization/AppId headers and query params like ?nin=...)
  return {
    status: err.response?.status,
    upstreamMessage: rawMessage,
  };
}

function isNinNotFoundError(status?: number, upstreamMessage?: string): boolean {
  if (status === 404) return true;
  if (status !== 400 && status !== 422) return false;
  const msg = (upstreamMessage ?? '').toLowerCase();
  return (
    msg.includes('not found') ||
    msg.includes('no record') ||
    msg.includes('invalid nin')
  );
}

export class KycProvider {
  /**
   * Verifies a Nigerian NIN via Dojah GET /api/v1/kyc/nin and strictly matches first + last name.
   */
  async verifyNin(
    nin: string,
    expected: { firstName: string; lastName: string }
  ): Promise<IdentityVerificationResult> {
    const cleanNin = nin.trim();
    if (!/^\d{11}$/.test(cleanNin)) {
      throw new AppError('NIN must be an 11-digit numeric string', 400, 'INVALID_NIN_FORMAT');
    }

    const expectedFirst = normalizeName(expected.firstName);
    const expectedLast = normalizeName(expected.lastName);
    if (expectedFirst.length < 2 || expectedLast.length < 2) {
      throw new AppError(
        'Your profile must include both a valid first name and last name before NIN verification.',
        400,
        'PROFILE_NAME_INCOMPLETE'
      );
    }

    const headers = getDojahHeaders();
    if (!headers) {
      logger.warn('DOJAH credentials not set — using non-production sandbox NIN verification');
      return {
        verified: true,
        firstNameMatch: true,
        lastNameMatch: true,
        fullNameMatch: true,
        providerReference: `SANDBOX-NIN-${Date.now()}`,
      };
    }

    try {
      const response = await axios.get<DojahNinApiResponse>(
        `${DOJAH_BASE_URL}/api/v1/kyc/nin`,
        {
          params: { nin: cleanNin },
          headers,
          timeout: DOJAH_TIMEOUT_MS,
        }
      );

      const entity = response.data?.entity;
      const rawFirst = typeof entity?.first_name === 'string' ? entity.first_name.trim() : '';
      const rawLast = typeof entity?.last_name === 'string' ? entity.last_name.trim() : '';

      if (!entity || !rawFirst || !rawLast) {
        return {
          verified: false,
          firstNameMatch: false,
          lastNameMatch: false,
          fullNameMatch: false,
          providerReference: '',
        };
      }

      const nimcFirst = normalizeName(rawFirst);
      const nimcMiddle = normalizeName(entity.middle_name);
      const nimcLast = normalizeName(rawLast);

      // Exact match on first name (also permits "first middle" in the first-name box)
      const firstNameMatch =
        expectedFirst === nimcFirst ||
        (nimcMiddle.length > 0 && expectedFirst === `${nimcFirst} ${nimcMiddle}`);

      // Strict exact match on surname (after stripping hyphens, accents, and extra spaces)
      const lastNameMatch = expectedLast === nimcLast;

      return {
        verified: true,
        firstNameMatch,
        lastNameMatch,
        fullNameMatch: firstNameMatch && lastNameMatch,
        providerReference: response.data?.reference_id ?? `DOJAH-${Date.now()}`,
        nimc: {
          gender: entity.gender ?? null,
          dateOfBirth: entity.date_of_birth ?? null,
          phoneNumber: entity.phone_number ?? null,
          employmentStatus: entity.employment_status ?? null,
          maritalStatus: entity.marital_status ?? null,
          hasPhoto: typeof entity.photo === 'string' && entity.photo.trim().length > 0,
        },
      };
    } catch (err) {
      const meta = extractSafeErrorMeta(err);

      if (isNinNotFoundError(meta.status, meta.upstreamMessage)) {
        return {
          verified: false,
          firstNameMatch: false,
          lastNameMatch: false,
          fullNameMatch: false,
          providerReference: '',
        };
      }

      logger.error(meta, 'Dojah NIN verification API failure');
      throw new AppError(
        'Unable to verify NIN with NIMC gateway at this moment',
        502,
        'KYC_GATEWAY_ERROR'
      );
    }
  }

  /**
   * Verifies a Nigerian FRSC Rider's Card / Driver's License via Dojah.
   */
  async verifyFrscLicense(licenseNumber: string): Promise<IdentityVerificationResult> {
    const cleanLicense = licenseNumber.trim();
    if (cleanLicense.length < 8) {
      throw new AppError('Invalid FRSC license number format', 400, 'INVALID_LICENSE_FORMAT');
    }

    const headers = getDojahHeaders();
    if (!headers) {
      logger.warn('DOJAH credentials not set — using non-production sandbox FRSC verification');
      return {
        verified: true,
        firstNameMatch: true,
        lastNameMatch: true,
        fullNameMatch: true,
        providerReference: `SANDBOX-FRSC-${Date.now()}`,
      };
    }

    try {
      const response = await axios.get<{
        entity?: { license_no?: string };
        reference_id?: string;
      }>(`${DOJAH_BASE_URL}/api/v1/kyc/dl`, {
        params: { license_number: cleanLicense },
        headers,
        timeout: DOJAH_TIMEOUT_MS,
      });

      const valid = Boolean(response.data?.entity?.license_no);
      return {
        verified: valid,
        firstNameMatch: valid,
        lastNameMatch: valid,
        fullNameMatch: valid,
        providerReference: response.data?.reference_id ?? `DOJAH-FRSC-${Date.now()}`,
      };
    } catch (err) {
      logger.error(extractSafeErrorMeta(err), 'Dojah FRSC license verification failed');
      throw new AppError('Unable to verify FRSC license right now', 502, 'KYC_GATEWAY_ERROR');
    }
  }

  /**
   * Verifies Nigerian CAC Corporate Registration for Tier 2 E-Commerce Merchants.
   */
  async verifyCacNumber(cacNumber: string): Promise<IdentityVerificationResult> {
    const cleaned = cacNumber.trim().toUpperCase();
    if (!/^(RC|BN|IT)?\d{5,10}$/.test(cleaned)) {
      throw new AppError('Invalid CAC RC/BN registration number format', 400, 'INVALID_CAC_FORMAT');
    }

    const headers = getDojahHeaders();
    if (!headers) {
      logger.warn('DOJAH credentials not set — using non-production sandbox CAC verification');
      return {
        verified: true,
        firstNameMatch: true,
        lastNameMatch: true,
        fullNameMatch: true,
        providerReference: `SANDBOX-CAC-${Date.now()}`,
      };
    }

    try {
      const response = await axios.get<{
        entity?: { company_name?: string };
        reference_id?: string;
      }>(`${DOJAH_BASE_URL}/api/v1/kyc/cac`, {
        params: { rc_number: cleaned },
        headers,
        timeout: DOJAH_TIMEOUT_MS,
      });

      const valid = Boolean(response.data?.entity?.company_name);
      return {
        verified: valid,
        firstNameMatch: valid,
        lastNameMatch: valid,
        fullNameMatch: valid,
        providerReference: response.data?.reference_id ?? `DOJAH-CAC-${Date.now()}`,
      };
    } catch (err) {
      logger.error(extractSafeErrorMeta(err), 'Dojah CAC verification failed');
      throw new AppError('Unable to verify CAC registration right now', 502, 'KYC_GATEWAY_ERROR');
    }
  }
}

export const kycProvider = new KycProvider();