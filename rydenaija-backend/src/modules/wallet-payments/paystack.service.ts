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
  timeout: 15_000,
});

export class PaystackService {
  /**
   * Provisions a Dedicated Virtual Account (DVA) for instant Naira transfers & PoD escrow.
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
      logger.error({ err }, 'Paystack DVA provisioning error');
      throw new AppError(
        'Failed to provision dedicated Naira virtual account',
        502,
        'PAYSTACK_DVA_FAILED'
      );
    }
  }

  /**
   * Resolves a Nigerian NUBAN bank account name before payout.
   */
  async resolveBankAccount(accountNumber: string, bankCode: string): Promise<string> {
    try {
      const res = await paystackClient.get('/bank/resolve', {
        params: { account_number: accountNumber, bank_code: bankCode },
      });
      return res.data?.data?.account_name as string;
    } catch (err) {
      logger.warn({ err, accountNumber, bankCode }, 'Bank account resolution failed');
      throw new AppError('Could not verify Nigerian bank account details', 400, 'INVALID_BANK_ACCOUNT');
    }
  }

  /**
   * Initiates an instant Naira bank transfer to a rider or merchant's verified bank account.
   */
  async initiateBankPayout(params: {
    accountName: string;
    accountNumber: string;
    bankCode: string;
    amountNgn: number;
    reference: string;
    reason: string;
  }): Promise<{ transferCode: string; status: string }> {
    try {
      const recipientRes = await paystackClient.post('/transferrecipient', {
        type: 'nuban',
        name: params.accountName,
        account_number: params.accountNumber,
        bank_code: params.bankCode,
        currency: 'NGN',
      });

      const recipientCode = recipientRes.data?.data?.recipient_code;

      const transferRes = await paystackClient.post('/transfer', {
        source: 'balance',
        amount: Math.round(params.amountNgn * 100), // Paystack expects kobo
        recipient: recipientCode,
        reference: params.reference,
        reason: params.reason,
      });

      return {
        transferCode: transferRes.data?.data?.transfer_code,
        status: transferRes.data?.data?.status,
      };
    } catch (err) {
      logger.error({ err, reference: params.reference }, 'Paystack transfer initiation failed');
      throw new AppError('Bank withdrawal transfer failed', 502, 'PAYSTACK_TRANSFER_FAILED');
    }
  }
}

export const paystackService = new PaystackService();