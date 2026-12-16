import axios from 'axios';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';

export interface IdentityVerificationResult {
  verified: boolean;
  fullNameMatch: boolean;
  providerReference: string;
}

export class KycProvider {
  /**
   * Verifies a Nigerian NIN / vNIN via Dojah API.
   */
  async verifyNin(nin: string, expectedFullName: string): Promise<IdentityVerificationResult> {
    if (!/^\d{11}$/.test(nin.trim())) {
      throw new AppError('NIN must be an 11-digit numeric string', 400, 'INVALID_NIN_FORMAT');
    }

    if (!env.DOJAH_APP_ID || !env.DOJAH_SECRET_KEY) {
      if (env.NODE_ENV === 'production') {
        throw new AppError('KYC provider credentials missing in production', 500, 'KYC_CONFIG_ERROR');
      }
      logger.warn('DOJAH credentials not set — using non-production sandbox NIN verification');
      return {
        verified: true,
        fullNameMatch: true,
        providerReference: `SANDBOX-NIN-${Date.now()}`,
      };
    }

    try {
      const response = await axios.get('https://api.dojah.io/api/v1/kyc/nin', {
        params: { nin: nin.trim() },
        headers: {
          AppId: env.DOJAH_APP_ID,
          Authorization: env.DOJAH_SECRET_KEY,
        },
        timeout: 10_000,
      });

      const entity = response.data?.entity;
      if (!entity?.first_name) {
        return { verified: false, fullNameMatch: false, providerReference: '' };
      }

      const apiName = `${entity.first_name} ${entity.last_name}`.toLowerCase();
      const normalizedExpected = expectedFullName.toLowerCase();
      const firstToken = normalizedExpected.split(/\s+/)[0] ?? '';

      return {
        verified: true,
        fullNameMatch: firstToken.length > 1 && apiName.includes(firstToken),
        providerReference: response.data?.reference_id ?? `DOJAH-${Date.now()}`,
      };
    } catch (err) {
      logger.error({ err }, 'Dojah NIN verification API failure');
      throw new AppError('Unable to verify NIN with NIMC gateway at this moment', 502, 'KYC_GATEWAY_ERROR');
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