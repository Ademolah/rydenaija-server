import axios from 'axios';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';

export interface IdentityVerificationResult {
  verified: boolean;
  firstNameMatch: boolean;
  lastNameMatch: boolean;
  fullNameMatch: boolean;
  providerReference: string;
}

function normalizeName(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export class KycProvider {
  /**
   * Verifies a Nigerian NIN via Dojah API and strictly matches first + last name.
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

    if (!env.DOJAH_APP_ID || !env.DOJAH_SECRET_KEY) {
      if (env.NODE_ENV === 'production') {
        throw new AppError('KYC provider credentials missing in production', 500, 'KYC_CONFIG_ERROR');
      }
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
      const response = await axios.get('https://api.dojah.io/api/v1/kyc/nin', {
        params: { nin: cleanNin },
        headers: {
          AppId: env.DOJAH_APP_ID,
          Authorization: env.DOJAH_SECRET_KEY,
        },
        timeout: 10_000,
      });

      const entity = response.data?.entity as
        | { first_name?: string; middle_name?: string; last_name?: string }
        | undefined;

      if (!entity?.first_name || !entity?.last_name) {
        return {
          verified: false,
          firstNameMatch: false,
          lastNameMatch: false,
          fullNameMatch: false,
          providerReference: '',
        };
      }

      const nimcFirst = normalizeName(entity.first_name);
      const nimcMiddle = normalizeName(entity.middle_name);
      const nimcLast = normalizeName(entity.last_name);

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
      };
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) {
        return {
          verified: false,
          firstNameMatch: false,
          lastNameMatch: false,
          fullNameMatch: false,
          providerReference: '',
        };
      }

      logger.error(
        {
          status: axios.isAxiosError(err) ? err.response?.status : undefined,
          err: err instanceof Error ? err.message : err,
        },
        'Dojah NIN verification API failure'
      );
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
    if (licenseNumber.trim().length < 8) {
      throw new AppError('Invalid FRSC license number format', 400, 'INVALID_LICENSE_FORMAT');
    }

    if (!env.DOJAH_APP_ID || !env.DOJAH_SECRET_KEY) {
      if (env.NODE_ENV === 'production') {
        throw new AppError('KYC provider credentials missing in production', 500, 'KYC_CONFIG_ERROR');
      }
      return {
        verified: true,
        firstNameMatch: true,
        lastNameMatch: true,
        fullNameMatch: true,
        providerReference: `SANDBOX-FRSC-${Date.now()}`,
      };
    }

    try {
      const response = await axios.get('https://api.dojah.io/api/v1/kyc/dl', {
        params: { license_number: licenseNumber.trim() },
        headers: {
          AppId: env.DOJAH_APP_ID,
          Authorization: env.DOJAH_SECRET_KEY,
        },
        timeout: 10_000,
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
      logger.error({ err }, 'Dojah FRSC license verification failed');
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

    if (!env.DOJAH_APP_ID || !env.DOJAH_SECRET_KEY) {
      if (env.NODE_ENV === 'production') {
        throw new AppError('KYC provider credentials missing in production', 500, 'KYC_CONFIG_ERROR');
      }
      return {
        verified: true,
        firstNameMatch: true,
        lastNameMatch: true,
        fullNameMatch: true,
        providerReference: `SANDBOX-CAC-${Date.now()}`,
      };
    }

    try {
      const response = await axios.get('https://api.dojah.io/api/v1/kyc/cac', {
        params: { rc_number: cleaned },
        headers: {
          AppId: env.DOJAH_APP_ID,
          Authorization: env.DOJAH_SECRET_KEY,
        },
        timeout: 10_000,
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
      logger.error({ err }, 'Dojah CAC verification failed');
      throw new AppError('Unable to verify CAC registration right now', 502, 'KYC_GATEWAY_ERROR');
    }
  }
}

export const kycProvider = new KycProvider();