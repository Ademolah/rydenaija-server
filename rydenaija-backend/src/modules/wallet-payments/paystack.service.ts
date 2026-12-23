import axios from 'axios';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';

const paystackClient = axios.create({
  baseURL: 'https://api.paystack.co',
  headers: {
    Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
    'Content-Type': 'application/json',
  },
  timeout: 20_000,
});

export interface PaystackBank {
  name: string;
  code: string;
  slug: string;
}

export interface PaystackVerifyResult {
  transactionId: number;
  reference: string;
  status: string;
  amountKobo: number;
  currency: string;
  channel: string | null;
  feesKobo: number;
  paidAt: string | null;
  metadata: Record<string, unknown>;
}

export interface PaystackTransferResult {
  transferCode: string | null;
  status: string;
  amountKobo: number | null;
  reference: string;
}

const BANK_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
let cachedBanks: { fetchedAt: number; items: PaystackBank[] } | null = null;

function extractPaystackMessage(err: unknown): string | undefined {
  if (!axios.isAxiosError(err)) return undefined;
  const msg = (err.response?.data as { message?: unknown } | undefined)?.message;
  return typeof msg === 'string' ? msg : undefined;
}

/**
 * Distinguishes definitive Paystack rejections (transfer definitely NOT created)
 * from ambiguous network/5xx timeouts (transfer MIGHT have succeeded).
 */
export function isDefinitivePaystackRejection(err: unknown): boolean {
  if (!axios.isAxiosError(err) || !err.response) return false;
  return err.response.status >= 400 && err.response.status < 500;
}

export class PaystackService {
  estimateTransferFeeKobo(amountKobo: number): number {
    const baseFeeKobo =
      amountKobo <= 500_000 ? 1_000 : amountKobo <= 5_000_000 ? 2_500 : 5_000;
    const stampDutyKobo = amountKobo >= 1_000_000 ? 5_000 : 0;
    return baseFeeKobo + stampDutyKobo;
  }

  /**
   * Lists active Nigerian banks (cached in memory for 6 hours).
   */
  async listNigerianBanks(): Promise<PaystackBank[]> {
    if (cachedBanks && Date.now() - cachedBanks.fetchedAt < BANK_CACHE_TTL_MS) {
      return cachedBanks.items;
    }

    try {
      const res = await paystackClient.get('/bank', {
        params: { country: 'nigeria', currency: 'NGN' },
      });

      const raw = (res.data?.data ?? []) as Array<{
        name?: string;
        code?: string;
        slug?: string;
        active?: boolean;
        is_deleted?: boolean;
      }>;

      const byCode = new Map<string, PaystackBank>();
      for (const b of raw) {
        if (!b.code || !b.name || b.active === false || b.is_deleted === true) continue;
        if (!byCode.has(b.code)) {
          byCode.set(b.code, {
            name: b.name.trim(),
            code: b.code.trim(),
            slug: (b.slug ?? b.code).trim(),
          });
        }
      }

      const items = [...byCode.values()].sort((a, b) => a.name.localeCompare(b.name));
      cachedBanks = { fetchedAt: Date.now(), items };
      return items;
    } catch (err) {
      logger.error({ err, upstream: extractPaystackMessage(err) }, 'Failed to fetch Paystack bank list');
      if (cachedBanks) return cachedBanks.items;
      throw new AppError('Could not load Nigerian banks right now', 502, 'PAYSTACK_BANKS_FAILED');
    }
  }

  /**
   * Initializes a Paystack hosted checkout session for an in-app WebView modal.
   */
  async initializeTransaction(params: {
    email: string;
    amountKobo: number;
    reference: string;
    callbackUrl: string;
    channels?: Array<'card' | 'bank_transfer' | 'ussd' | 'bank'>;
    metadata?: Record<string, unknown>;
  }): Promise<{ authorizationUrl: string; accessCode: string; reference: string }> {
    if (!Number.isInteger(params.amountKobo) || params.amountKobo < 10_000) {
      throw new AppError('Payment amount must be at least ₦100', 400, 'INVALID_AMOUNT');
    }

    try {
      const res = await paystackClient.post('/transaction/initialize', {
        email: params.email,
        amount: params.amountKobo,
        currency: 'NGN',
        reference: params.reference,
        callback_url: params.callbackUrl,
        channels: params.channels ?? ['card', 'bank_transfer', 'ussd', 'bank'],
        metadata: params.metadata ?? {},
      });

      const data = res.data?.data as
        | { authorization_url?: string; access_code?: string; reference?: string }
        | undefined;

      if (!data?.authorization_url || !data?.access_code) {
        throw new Error('Incomplete initialize payload from Paystack');
      }

      return {
        authorizationUrl: data.authorization_url,
        accessCode: data.access_code,
        reference: data.reference ?? params.reference,
      };
    } catch (err) {
      logger.error(
        { err, reference: params.reference, upstream: extractPaystackMessage(err) },
        'Paystack transaction initialization failed'
      );
      throw new AppError(
        'Could not start payment checkout. Please try again.',
        502,
        'PAYSTACK_INIT_FAILED'
      );
    }
  }

  /**
   * Verifies a transaction directly with Paystack (never trust mobile callbacks alone).
   */
  async verifyTransaction(reference: string): Promise<PaystackVerifyResult> {
    try {
      const res = await paystackClient.get(
        `/transaction/verify/${encodeURIComponent(reference.trim())}`
      );
      const data = res.data?.data;
      if (!data) {
        throw new Error('Missing verify payload from Paystack');
      }

      return {
        transactionId: Number(data.id),
        reference: String(data.reference),
        status: String(data.status ?? '').toLowerCase(),
        amountKobo: Math.round(Number(data.amount ?? 0)),
        currency: String(data.currency ?? '').toUpperCase(),
        channel: data.channel ? String(data.channel) : null,
        feesKobo: Math.round(Number(data.fees ?? 0)),
        paidAt: data.paid_at ? String(data.paid_at) : null,
        metadata:
          data.metadata && typeof data.metadata === 'object'
            ? (data.metadata as Record<string, unknown>)
            : {},
      };
    } catch (err) {
      logger.warn(
        { err, reference, upstream: extractPaystackMessage(err) },
        'Paystack transaction verify failed'
      );
      throw new AppError('Could not confirm payment status right now', 502, 'PAYSTACK_VERIFY_FAILED');
    }
  }

  /**
   * Creates a full or partial refund for a settled Paystack charge.
   */
  async createRefund(params: {
    transaction: string | number;
    amountKobo?: number;
    customerNote: string;
    merchantNote: string;
  }): Promise<{ paystackRefundId: number | null; status: string }> {
    try {
      const body: Record<string, unknown> = {
        transaction: params.transaction,
        currency: 'NGN',
        customer_note: params.customerNote.slice(0, 250),
        merchant_note: params.merchantNote.slice(0, 250),
      };
      if (params.amountKobo !== undefined) {
        body.amount = params.amountKobo;
      }

      const res = await paystackClient.post('/refund', body);
      const data = res.data?.data;
      return {
        paystackRefundId: data?.id ? Number(data.id) : null,
        status: String(data?.status ?? 'pending').toLowerCase(),
      };
    } catch (err) {
      logger.error(
        { err, transaction: params.transaction, upstream: extractPaystackMessage(err) },
        'Paystack refund request failed'
      );
      throw new AppError(
        extractPaystackMessage(err) ?? 'Could not initiate Paystack refund',
        502,
        'PAYSTACK_REFUND_FAILED'
      );
    }
  }

  /**
   * Retries a refund stuck in `needs-attention` using the customer's bank details.
   * Confirm the exact bank field key (`bank_id` vs `bank_code`) in Paystack docs when testing.
   */
  async retryRefundWithCustomerDetails(params: {
    paystackRefundId: number;
    accountNumber: string;
    bankId: string;
  }): Promise<{ status: string }> {
    try {
      const res = await paystackClient.post(
        `/refund/retry_with_customer_details/${params.paystackRefundId}`,
        {
          refund_account_details: {
            currency: 'NGN',
            account_number: params.accountNumber,
            bank_id: params.bankId,
          },
        }
      );
      return {
        status: String(res.data?.data?.status ?? 'processing').toLowerCase(),
      };
    } catch (err) {
      logger.error(
        { err, refundId: params.paystackRefundId, upstream: extractPaystackMessage(err) },
        'Paystack refund retry failed'
      );
      throw new AppError(
        extractPaystackMessage(err) ?? 'Could not retry refund with provided bank details',
        502,
        'PAYSTACK_REFUND_RETRY_FAILED'
      );
    }
  }

  /**
   * Provisions a Dedicated Virtual Account (DVA) — preserved for Phase 2 cash/DVA flow.
   */
  async createDedicatedVirtualAccount(params: {
    email: string;
    firstName: string;
    lastName: string;
    phone: string;
    preferredBank?: 'wema-bank' | 'titan-paystack';
  }): Promise<{ accountNumber: string; bankName: string; accountName: string }> {
    try {
      const customerRes = await paystackClient.post('/customer', {
        email: params.email,
        first_name: params.firstName,
        last_name: params.lastName,
        phone: params.phone,
      });

      const customerCode = customerRes.data?.data?.customer_code;
      if (!customerCode) {
        throw new Error('Missing customer_code from Paystack');
      }

      const dvaRes = await paystackClient.post('/dedicated_account', {
        customer: customerCode,
        preferred_bank: params.preferredBank ?? 'titan-paystack',
      });

      const account = dvaRes.data?.data;
      return {
        accountNumber: account.account_number,
        bankName: account.bank?.name ?? 'Paystack-Titan',
        accountName: account.account_name,
      };
    } catch (err) {
      logger.error({ err, upstream: extractPaystackMessage(err) }, 'Paystack DVA provisioning error');
      throw new AppError(
        'Failed to provision dedicated Naira virtual account',
        502,
        'PAYSTACK_DVA_FAILED'
      );
    }
  }

  /**
   * Resolves a Nigerian NUBAN bank account name before saving or paying out.
   */
  async resolveBankAccount(accountNumber: string, bankCode: string): Promise<string> {
    try {
      const res = await paystackClient.get('/bank/resolve', {
        params: { account_number: accountNumber.trim(), bank_code: bankCode.trim() },
      });
      const accountName = res.data?.data?.account_name;
      if (!accountName || typeof accountName !== 'string') {
        throw new Error('Empty account name returned from Paystack');
      }
      return accountName.trim();
    } catch (err) {
      logger.warn(
        { err, bankCode, upstream: extractPaystackMessage(err) },
        'Bank account resolution failed'
      );
      throw new AppError(
        'Could not verify those Nigerian bank account details',
        400,
        'INVALID_BANK_ACCOUNT'
      );
    }
  }

  /**
   * Creates a reusable Paystack transfer recipient tied to a verified NUBAN account.
   */
  async createTransferRecipient(params: {
    accountName: string;
    accountNumber: string;
    bankCode: string;
  }): Promise<string> {
    try {
      const res = await paystackClient.post('/transferrecipient', {
        type: 'nuban',
        name: params.accountName,
        account_number: params.accountNumber,
        bank_code: params.bankCode,
        currency: 'NGN',
      });
      const code = res.data?.data?.recipient_code;
      if (!code || typeof code !== 'string') {
        throw new Error('Missing recipient_code from Paystack');
      }
      return code;
    } catch (err) {
      logger.error(
        { err, bankCode: params.bankCode, upstream: extractPaystackMessage(err) },
        'Paystack transferrecipient creation failed'
      );
      throw new AppError(
        'Could not register bank account for payouts',
        502,
        'PAYSTACK_RECIPIENT_FAILED'
      );
    }
  }

  /**
   * Initiates a Naira transfer from Senddly's Paystack balance to a saved recipient_code.
   */
  async initiateTransfer(params: {
    recipientCode: string;
    amountKobo: number;
    reference: string;
    reason: string;
  }): Promise<PaystackTransferResult> {
    const res = await paystackClient.post('/transfer', {
      source: 'balance',
      amount: params.amountKobo,
      recipient: params.recipientCode,
      reference: params.reference,
      reason: params.reason.slice(0, 100),
    });

    const data = res.data?.data;
    return {
      transferCode: data?.transfer_code ? String(data.transfer_code) : null,
      status: String(data?.status ?? 'pending').toLowerCase(),
      amountKobo: data?.amount ? Math.round(Number(data.amount)) : params.amountKobo,
      reference: String(data?.reference ?? params.reference),
    };
  }

  async verifyTransfer(reference: string): Promise<PaystackTransferResult> {
    try {
      const res = await paystackClient.get(
        `/transfer/verify/${encodeURIComponent(reference.trim())}`
      );
      const data = res.data?.data;
      return {
        transferCode: data?.transfer_code ? String(data.transfer_code) : null,
        status: String(data?.status ?? 'pending').toLowerCase(),
        amountKobo: data?.amount ? Math.round(Number(data.amount)) : null,
        reference: String(data?.reference ?? reference),
      };
    } catch (err) {
      logger.warn(
        { err, reference, upstream: extractPaystackMessage(err) },
        'Paystack transfer verify failed'
      );
      throw new AppError('Could not verify transfer status', 502, 'PAYSTACK_TRANSFER_VERIFY_FAILED');
    }
  }
}

export const paystackService = new PaystackService();