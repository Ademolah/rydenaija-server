import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';
import { paystackService } from './paystack.service.js';

export type LedgerTxType =
  | 'WALLET_TOPUP'
  | 'DELIVERY_ESCROW_HOLD'
  | 'DELIVERY_FEE_CREDIT'
  | 'PLATFORM_COMMISSION_DEBIT'
  | 'POD_MERCHANT_ESCROW_CREDIT'
  | 'FLEET_REMITTANCE_SPLIT'
  | 'BANK_PAYOUT_WITHDRAWAL'
  | 'CANCELLATION_COMPENSATION'
  | 'REFUND_CREDIT';

export class LedgerService {
  /**
   * Idempotently credits a user's Naira wallet and appends an immutable ledger row.
   */
  async creditWallet(params: {
    userId: string;
    amountNgn: number;
    txType: LedgerTxType;
    reference: string;
    deliveryId?: string;
    metadata?: Record<string, unknown>;
  }) {
    if (params.amountNgn <= 0) {
      throw new AppError('Credit amount must be greater than zero', 400, 'INVALID_AMOUNT');
    }

    // Check idempotency first
    const { data: existingTx } = await supabaseAdmin
      .from('ledger_transactions')
      .select('*')
      .eq('reference', params.reference)
      .maybeSingle();

    if (existingTx) {
      return existingTx;
    }

    const { data: wallet, error: walletErr } = await supabaseAdmin
      .from('wallets')
      .select('*')
      .eq('user_id', params.userId)
      .single();

    if (walletErr || !wallet) {
      throw new AppError('User wallet not found', 404, 'WALLET_NOT_FOUND');
    }

    const balanceBefore = Number(wallet.available_balance);
    const balanceAfter = Number((balanceBefore + params.amountNgn).toFixed(2));

    const { error: updateErr } = await supabaseAdmin
      .from('wallets')
      .update({ available_balance: balanceAfter })
      .eq('id', wallet.id)
      .eq('available_balance', wallet.available_balance); // Optimistic concurrency guard

    if (updateErr) {
      throw new AppError('Concurrent wallet update conflict; please retry', 409, 'WALLET_CONFLICT');
    }

    const { data: tx, error: txErr } = await supabaseAdmin
      .from('ledger_transactions')
      .insert({
        wallet_id: wallet.id,
        delivery_id: params.deliveryId ?? null,
        direction: 'CREDIT',
        amount: params.amountNgn,
        balance_before: balanceBefore,
        balance_after: balanceAfter,
        tx_type: params.txType,
        reference: params.reference,
        metadata: (params.metadata ?? {}) as never,
      })
      .select('*')
      .single();

    if (txErr || !tx) {
      throw new AppError('Failed to append credit ledger entry', 500, 'LEDGER_INSERT_FAILED', txErr);
    }

    return tx;
  }

  /**
   * Debits a user's wallet and initiates an instant Nigerian NUBAN bank payout.
   */
  async withdrawToBank(params: {
    userId: string;
    amountNgn: number;
    accountNumber: string;
    bankCode: string;
    reference: string;
  }) {
    if (params.amountNgn < 500) {
      throw new AppError('Minimum bank withdrawal is ₦500', 400, 'MIN_WITHDRAWAL_500');
    }

    const { data: wallet } = await supabaseAdmin
      .from('wallets')
      .select('*')
      .eq('user_id', params.userId)
      .single();

    if (!wallet || wallet.is_frozen) {
      throw new AppError('Wallet unavailable or frozen for compliance review', 403, 'WALLET_FROZEN');
    }

    const balanceBefore = Number(wallet.available_balance);
    if (balanceBefore < params.amountNgn) {
      throw new AppError('Insufficient available Naira wallet balance', 400, 'INSUFFICIENT_FUNDS');
    }

    const accountName = await paystackService.resolveBankAccount(
      params.accountNumber,
      params.bankCode
    );

    const balanceAfter = Number((balanceBefore - params.amountNgn).toFixed(2));

    const { error: debitErr } = await supabaseAdmin
      .from('wallets')
      .update({ available_balance: balanceAfter })
      .eq('id', wallet.id)
      .eq('available_balance', wallet.available_balance);

    if (debitErr) {
      throw new AppError('Wallet balance changed during withdrawal; retry', 409, 'WALLET_CONFLICT');
    }

    const { data: tx, error: txErr } = await supabaseAdmin
      .from('ledger_transactions')
      .insert({
        wallet_id: wallet.id,
        direction: 'DEBIT',
        amount: params.amountNgn,
        balance_before: balanceBefore,
        balance_after: balanceAfter,
        tx_type: 'BANK_PAYOUT_WITHDRAWAL',
        reference: params.reference,
        metadata: {
          accountNumber: params.accountNumber,
          bankCode: params.bankCode,
          accountName,
        } as never,
      })
      .select('*')
      .single();

    if (txErr || !tx) {
      throw new AppError('Failed to record withdrawal ledger debit', 500, 'LEDGER_DEBIT_FAILED');
    }

    const payout = await paystackService.initiateBankPayout({
      accountName,
      accountNumber: params.accountNumber,
      bankCode: params.bankCode,
      amountNgn: params.amountNgn,
      reference: params.reference,
      reason: 'Rydenaija Instant Wallet Payout',
    });

    return { transaction: tx, payout };
  }
}

export const ledgerService = new LedgerService();