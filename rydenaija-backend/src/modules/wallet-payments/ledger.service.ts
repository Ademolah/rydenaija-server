import { supabaseAdmin } from '../../config/supabase.js';
import { dispatchWithdrawalSuccessEmail } from '../email/email.dispatchers.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import {
  computeNameMatchStatus,
  generateDeterministicReference,
} from '../../utils/crypto.js';
import { isDefinitivePaystackRejection, paystackService } from './paystack.service.js';

export type LedgerTxType =
  | 'WALLET_TOPUP'
  | 'DELIVERY_ESCROW_HOLD'
  | 'DELIVERY_FEE_CREDIT'
  | 'PLATFORM_COMMISSION_DEBIT'
  | 'POD_MERCHANT_ESCROW_CREDIT'
  | 'FLEET_REMITTANCE_SPLIT'
  | 'BANK_PAYOUT_WITHDRAWAL'
  | 'CANCELLATION_COMPENSATION'
  | 'REFUND_CREDIT'
  | 'PAYOUT_REVERSAL_CREDIT'
  | 'REVERSAL_DEBIT'
  | 'CHARGEBACK_RESERVE_DEBIT';

export interface SavedBankAccountDto {
  accountNumber: string;
  accountLast4: string;
  bankCode: string;
  bankName: string | null;
  accountName: string | null;
  nameMatch: string;
  verifiedAt: string | null;
}

function mapRpcError(err: { message?: string } | null, fallback: string): AppError {
  const msg = err?.message ?? '';
  if (msg.includes('INVALID_AMOUNT')) {
    return new AppError('Amount must be greater than zero', 400, 'INVALID_AMOUNT');
  }
  if (msg.includes('MIN_WITHDRAWAL_500')) {
    return new AppError('Minimum bank withdrawal is ₦500', 400, 'MIN_WITHDRAWAL_500');
  }
  if (msg.includes('WALLET_NOT_FOUND')) {
    return new AppError('User wallet not found', 404, 'WALLET_NOT_FOUND');
  }
  if (msg.includes('WALLET_FROZEN')) {
    return new AppError('Wallet is frozen for compliance review', 403, 'WALLET_FROZEN');
  }
  if (msg.includes('INSUFFICIENT_FUNDS')) {
    return new AppError('Insufficient available Naira wallet balance', 400, 'INSUFFICIENT_FUNDS');
  }
  if (msg.includes('REFERENCE_CONFLICT')) {
    return new AppError('Idempotency reference belongs to another wallet', 409, 'REFERENCE_CONFLICT');
  }
  return new AppError(fallback, 500, 'LEDGER_RPC_FAILED', err);
}

function mapTransferStatus(rawStatus: string): string {
  switch (rawStatus.toLowerCase()) {
    case 'success':
      return 'SUCCESS';
    case 'otp':
      return 'PENDING_OTP';
    case 'failed':
      return 'FAILED';
    case 'reversed':
      return 'REVERSED';
    default:
      return 'PROCESSING';
  }
}

export class LedgerService {
  /**
   * Atomically and idempotently credits a user's wallet using FOR UPDATE locking in Postgres.
   */
  async creditWallet(params: {
    userId: string;
    amountNgn: number;
    txType: LedgerTxType;
    reference: string;
    deliveryId?: string;
    metadata?: Record<string, unknown>;
  }) {
    const { data, error } = await supabaseAdmin.rpc('credit_wallet_atomic', {
      p_user_id: params.userId,
      p_amount_ngn: Number(params.amountNgn.toFixed(2)),
      p_tx_type: params.txType,
      p_reference: params.reference,
      ...(params.deliveryId ? { p_delivery_id: params.deliveryId } : {}),
      p_metadata: (params.metadata ?? {}) as never,
    });

    if (error) {
      throw mapRpcError(error, 'Failed to credit wallet atomically');
    }

    return data;
  }

  /**
   * Atomically reverses a failed or reversed bank payout back to the user's available balance.
   */
  async reverseWithdrawal(params: {
    originalReference: string;
    reason: string;
  }) {
    const reversalReference = `${params.originalReference}_rev`.slice(0, 64);

    const { data, error } = await supabaseAdmin.rpc('reverse_withdrawal_atomic', {
      p_original_reference: params.originalReference,
      p_reversal_reference: reversalReference,
      p_reason: params.reason,
    });

    if (error) {
      throw mapRpcError(error, 'Failed to reverse withdrawal to wallet');
    }

    return data;
  }

  /**
   * Reads a user's saved payout bank account from user_payout_accounts, falling back
   * to rider_profiles for legacy rider rows (never exposes raw recipient tokens).
   */
  async getSavedBankAccountForUser(
    userId: string,
    riderProfileId?: string | null
  ): Promise<SavedBankAccountDto | null> {
    const { data: universal, error: universalErr } = await supabaseAdmin
      .from('user_payout_accounts')
      .select('account_number, bank_code, bank_name, account_name, name_match, verified_at')
      .eq('user_id', userId)
      .maybeSingle();

    if (universalErr) {
      logger.warn({ err: universalErr, userId }, 'Failed to read user_payout_accounts');
    }

    if (universal?.account_number && universal.bank_code) {
      return {
        accountNumber: universal.account_number,
        accountLast4: universal.account_number.slice(-4),
        bankCode: universal.bank_code,
        bankName: universal.bank_name,
        accountName: universal.account_name,
        nameMatch: universal.name_match ?? 'MISMATCH_REVIEW',
        verifiedAt: universal.verified_at,
      };
    }

    if (riderProfileId) {
      return this.getSavedBankAccount(riderProfileId);
    }

    return null;
  }

  /**
   * Reads the rider's saved payout bank account from rider_profiles
   * (never exposes raw recipient tokens). Kept for backward compatibility.
   */
  async getSavedBankAccount(riderProfileId: string): Promise<SavedBankAccountDto | null> {
    const { data, error } = await supabaseAdmin
      .from('rider_profiles')
      .select(
        'payout_account_number, payout_bank_code, payout_bank_name, payout_account_name, payout_name_match, payout_account_verified_at'
      )
      .eq('id', riderProfileId)
      .single();

    if (error || !data || !data.payout_account_number || !data.payout_bank_code) {
      return null;
    }

    return {
      accountNumber: data.payout_account_number,
      accountLast4: data.payout_account_number.slice(-4),
      bankCode: data.payout_bank_code,
      bankName: data.payout_bank_name,
      accountName: data.payout_account_name,
      nameMatch: data.payout_name_match ?? 'MISMATCH_REVIEW',
      verifiedAt: data.payout_account_verified_at,
    };
  }

  /**
   * Verifies a NUBAN account, compares it to the user's legal name, creates a reusable
   * Paystack transfer recipient, persists it on user_payout_accounts, and mirrors it
   * onto rider_profiles when the user has a rider profile.
   */
  async saveBankAccount(params: {
    userId: string;
    riderProfileId?: string | null;
    legalName: string;
    accountNumber: string;
    bankCode: string;
    bankName?: string;
  }): Promise<SavedBankAccountDto> {
    const accountNumber = params.accountNumber.trim();
    const bankCode = params.bankCode.trim();

    if (!/^\d{10}$/.test(accountNumber) || !bankCode) {
      throw new AppError(
        'Provide a valid 10-digit NUBAN account number and bank code.',
        400,
        'INVALID_BANK_ACCOUNT'
      );
    }

    const banks = await paystackService.listNigerianBanks();
    const matchedBank = banks.find((b) => b.code === bankCode);
    const resolvedBankName = matchedBank?.name ?? params.bankName?.trim() ?? 'Nigerian Bank';

    const accountName = await paystackService.resolveBankAccount(accountNumber, bankCode);
    const nameMatch = computeNameMatchStatus(params.legalName, accountName);

    const recipientCode = await paystackService.createTransferRecipient({
      accountName,
      accountNumber,
      bankCode,
    });

    const now = new Date().toISOString();

    const { error: upsertErr } = await supabaseAdmin
      .from('user_payout_accounts')
      .upsert(
        {
          user_id: params.userId,
          account_number: accountNumber,
          bank_code: bankCode,
          bank_name: resolvedBankName,
          account_name: accountName,
          recipient_code: recipientCode,
          name_match: nameMatch,
          verified_at: now,
          updated_at: now,
        },
        { onConflict: 'user_id' }
      );

    if (upsertErr) {
      throw new AppError('Could not save verified bank account', 500, 'BANK_SAVE_FAILED', upsertErr);
    }

    if (params.riderProfileId) {
      const { error: mirrorErr } = await supabaseAdmin
        .from('rider_profiles')
        .update({
          payout_account_number: accountNumber,
          payout_bank_code: bankCode,
          payout_bank_name: resolvedBankName,
          payout_account_name: accountName,
          payout_recipient_code: recipientCode,
          payout_name_match: nameMatch,
          payout_account_verified_at: now,
          payout_updated_at: now,
        })
        .eq('id', params.riderProfileId);

      if (mirrorErr) {
        logger.error(
          { err: mirrorErr, userId: params.userId, riderProfileId: params.riderProfileId },
          'Failed to mirror payout bank account onto rider_profiles'
        );
      }
    }

    return {
      accountNumber,
      accountLast4: accountNumber.slice(-4),
      bankCode,
      bankName: resolvedBankName,
      accountName,
      nameMatch,
      verifiedAt: now,
    };
  }

  /**
   * Wrapper kept for backward compatibility with rider-only callers.
   */
  async saveRiderBankAccount(params: {
    riderProfileId: string;
    legalName: string;
    accountNumber: string;
    bankCode: string;
    bankName?: string;
  }) {
    const { data: riderRow, error } = await supabaseAdmin
      .from('rider_profiles')
      .select('user_id')
      .eq('id', params.riderProfileId)
      .single();

    if (error || !riderRow?.user_id) {
      throw new AppError('Rider profile not found', 404, 'RIDER_NOT_FOUND', error);
    }

    return this.saveBankAccount({
      userId: riderRow.user_id,
      riderProfileId: params.riderProfileId,
      legalName: params.legalName,
      accountNumber: params.accountNumber,
      bankCode: params.bankCode,
      bankName: params.bankName,
    });
  }

  /**
   * Removes a user's saved payout account from user_payout_accounts (and clears mirrored
   * rider_profiles payout fields). Historical payout_requests retain their own snapshot.
   */
  async removeBankAccount(userId: string, riderProfileId?: string | null) {
    const { error: delErr } = await supabaseAdmin
      .from('user_payout_accounts')
      .delete()
      .eq('user_id', userId);

    if (delErr) {
      throw new AppError('Could not remove saved bank account', 500, 'BANK_REMOVE_FAILED', delErr);
    }

    if (riderProfileId) {
      const { error: clearErr } = await supabaseAdmin
        .from('rider_profiles')
        .update({
          payout_account_number: null,
          payout_bank_code: null,
          payout_bank_name: null,
          payout_account_name: null,
          payout_recipient_code: null,
          payout_name_match: null,
          payout_account_verified_at: null,
          payout_updated_at: new Date().toISOString(),
        })
        .eq('id', riderProfileId);

      if (clearErr) {
        logger.error(
          { err: clearErr, userId, riderProfileId },
          'Failed to clear mirrored payout bank account on rider_profiles'
        );
      }
    }

    return { removed: true };
  }

  /**
   * Debits the wallet atomically and initiates a Paystack Transfer to the saved (or verified) account.
   * Uses a deterministic Paystack-safe reference and refuses blind rollback on ambiguous timeouts.
   */
  async withdrawToBank(params: {
    userId: string;
    riderProfileId?: string | null;
    legalName: string;
    amountNgn: number;
    idempotencyKey: string;
    accountNumber?: string;
    bankCode?: string;
  }) {
    if (params.amountNgn < 500) {
      throw new AppError('Minimum bank withdrawal is ₦500', 400, 'MIN_WITHDRAWAL_500');
    }

    const amountNgn = Number(params.amountNgn.toFixed(2));
    const amountKobo = Math.round(amountNgn * 100);
    const reference = generateDeterministicReference('wd', params.userId, params.idempotencyKey);

    // Return existing payout if the client retried with the same Idempotency-Key
    const { data: existingPayout } = await supabaseAdmin
      .from('payout_requests')
      .select('*')
      .eq('reference', reference)
      .maybeSingle();

    if (existingPayout) {
      return { payoutRequest: existingPayout, idempotentReplay: true };
    }

    // Resolve recipient from saved bank account (preferred) or explicit NUBAN input
    let bankCode = params.bankCode?.trim() ?? '';
    let bankName: string | null = null;
    let accountNumber = params.accountNumber?.trim() ?? '';
    let accountName = '';
    let recipientCode = '';

    if (!accountNumber || !bankCode) {
      let savedRecord: {
        accountNumber: string;
        bankCode: string;
        bankName: string | null;
        accountName: string | null;
        recipientCode: string;
        nameMatch: string | null;
      } | null = null;

      const { data: universal } = await supabaseAdmin
        .from('user_payout_accounts')
        .select(
          'account_number, bank_code, bank_name, account_name, recipient_code, name_match'
        )
        .eq('user_id', params.userId)
        .maybeSingle();

      if (
        universal?.recipient_code &&
        universal.account_number &&
        universal.bank_code
      ) {
        savedRecord = {
          accountNumber: universal.account_number,
          bankCode: universal.bank_code,
          bankName: universal.bank_name,
          accountName: universal.account_name,
          recipientCode: universal.recipient_code,
          nameMatch: universal.name_match,
        };
      } else if (params.riderProfileId) {
        const { data: rp } = await supabaseAdmin
          .from('rider_profiles')
          .select(
            'payout_account_number, payout_bank_code, payout_bank_name, payout_account_name, payout_recipient_code, payout_name_match'
          )
          .eq('id', params.riderProfileId)
          .single();

        if (
          rp?.payout_recipient_code &&
          rp.payout_account_number &&
          rp.payout_bank_code
        ) {
          savedRecord = {
            accountNumber: rp.payout_account_number,
            bankCode: rp.payout_bank_code,
            bankName: rp.payout_bank_name,
            accountName: rp.payout_account_name,
            recipientCode: rp.payout_recipient_code,
            nameMatch: rp.payout_name_match,
          };
        }
      }

      if (!savedRecord) {
        throw new AppError(
          'Add and verify your bank account before withdrawing.',
          400,
          'NO_BANK_ACCOUNT'
        );
      }

      if (params.riderProfileId && savedRecord.nameMatch === 'MISMATCH_REVIEW') {
        throw new AppError(
          'Your saved bank account name does not match your verified NIN name. Update it or contact Support.',
          403,
          'PAYOUT_NAME_MISMATCH'
        );
      }

      bankCode = savedRecord.bankCode;
      bankName = savedRecord.bankName;
      accountNumber = savedRecord.accountNumber;
      accountName = savedRecord.accountName ?? params.legalName;
      recipientCode = savedRecord.recipientCode;
    } else {
      if (!/^\d{10}$/.test(accountNumber) || !bankCode) {
        throw new AppError(
          'Provide a valid 10-digit NUBAN account number and bank code.',
          400,
          'INVALID_BANK_ACCOUNT'
        );
      }
      accountName = await paystackService.resolveBankAccount(accountNumber, bankCode);
      const nameMatch = computeNameMatchStatus(params.legalName, accountName);
      if (params.riderProfileId && nameMatch === 'MISMATCH_REVIEW') {
        throw new AppError(
          'Bank account name must match your verified NIN name for instant payouts.',
          403,
          'PAYOUT_NAME_MISMATCH'
        );
      }
      const banks = await paystackService.listNigerianBanks();
      bankName = banks.find((b) => b.code === bankCode)?.name ?? null;
      recipientCode = await paystackService.createTransferRecipient({
        accountName,
        accountNumber,
        bankCode,
      });
    }

    // 1. Atomically debit wallet via Postgres FOR UPDATE lock
    const { data: debitTx, error: rpcErr } = await supabaseAdmin.rpc(
      'reserve_withdrawal_atomic',
      {
        p_user_id: params.userId,
        p_amount_ngn: amountNgn,
        p_reference: reference,
        p_metadata: {
          accountNumberLast4: accountNumber.slice(-4),
          bankCode,
          bankName,
          accountName,
        },
      }
    );

    if (rpcErr || !debitTx) {
      throw mapRpcError(rpcErr, 'Could not reserve withdrawal balance');
    }

    const estimatedFeeKobo = paystackService.estimateTransferFeeKobo(amountKobo);

    // 2. Persist payout tracking row BEFORE calling Paystack
    const { data: payoutRow, error: insertErr } = await supabaseAdmin
      .from('payout_requests')
      .insert({
        user_id: params.userId,
        wallet_id: debitTx.wallet_id,
        reference,
        paystack_recipient_code: recipientCode,
        amount_kobo: amountKobo,
        transfer_fee_kobo: estimatedFeeKobo,
        bank_code: bankCode,
        bank_name: bankName,
        account_number: accountNumber,
        account_name: accountName,
        status: 'RESERVED',
        debit_ledger_tx_id: debitTx.id,
      })
      .select('*')
      .single();

    if (insertErr || !payoutRow) {
      await this.reverseWithdrawal({
        originalReference: reference,
        reason: 'Failed to create payout_requests tracking record',
      }).catch((e) => logger.error({ e, reference }, 'CRITICAL: withdrawal rollback failed'));
      throw new AppError('Could not prepare withdrawal request', 500, 'PAYOUT_RECORD_FAILED');
    }

    // 3. Initiate Paystack Transfer
    try {
      const transfer = await paystackService.initiateTransfer({
        recipientCode,
        amountKobo,
        reference,
        reason: 'Senddly Wallet Payout',
      });

      const mappedStatus = mapTransferStatus(transfer.status);
      const { data: updatedPayout } = await supabaseAdmin
        .from('payout_requests')
        .update({
          paystack_transfer_code: transfer.transferCode,
          status: mappedStatus,
          processed_at: mappedStatus === 'SUCCESS' ? new Date().toISOString() : null,
        })
        .eq('id', payoutRow.id)
        .select('*')
        .single();

      const finalPayout = updatedPayout ?? payoutRow;


      if (mappedStatus === 'SUCCESS') {
        void dispatchWithdrawalSuccessEmail({
          userId: params.userId,
          reference: finalPayout.reference,
          amountKobo: Number(finalPayout.amount_kobo),
          transferFeeKobo: Number(finalPayout.transfer_fee_kobo ?? 0),
          bankName: finalPayout.bank_name,
          bankCode: finalPayout.bank_code,
          accountNumber: finalPayout.account_number,
          accountHolderName: finalPayout.account_name,
          completedAtIso: finalPayout.processed_at ?? undefined,
        });


      }



      return {
        payoutRequest: finalPayout,
        transaction: debitTx,
        idempotentReplay: false,
      };
    } catch (err) {
      // Only auto-refund when Paystack explicitly rejected with 4xx (transfer never created)
      if (isDefinitivePaystackRejection(err)) {
        const reversalTx = await this.reverseWithdrawal({
          originalReference: reference,
          reason: 'Paystack rejected transfer initiation',
        });

        await supabaseAdmin
          .from('payout_requests')
          .update({
            status: 'FAILED',
            reversal_ledger_tx_id: reversalTx.id,
            failure_reason: 'Transfer rejected by payment provider',
          })
          .eq('id', payoutRow.id);

        logger.warn({ err, reference }, 'Paystack rejected payout; wallet refunded immediately');
        throw new AppError(
          'Bank withdrawal could not be processed. Your wallet balance has been restored.',
          502,
          'PAYSTACK_TRANSFER_REJECTED'
        );
      }

      // Network timeout or 5xx: leave RESERVED/PROCESSING so webhook or verify reconciles safely
      await supabaseAdmin
        .from('payout_requests')
        .update({
          status: 'PROCESSING',
          failure_reason: 'Awaiting provider confirmation after timeout',
        })
        .eq('id', payoutRow.id);

      logger.error({ err, reference }, 'Ambiguous Paystack transfer error; awaiting reconciliation');
      return {
        payoutRequest: { ...payoutRow, status: 'PROCESSING' },
        transaction: debitTx,
        pendingReconciliation: true,
        idempotentReplay: false,
      };
    }
  }
}

export const ledgerService = new LedgerService();