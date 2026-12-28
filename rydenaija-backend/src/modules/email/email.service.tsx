import { render } from '@react-email/render';
import type { ReactElement } from 'react';
import { Resend } from 'resend';
import { logger } from '../../config/logger.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { getEmailConfig } from './email.config.js';
import type {
  AuthOtpEmailInput,
  DeliveryCompletedEmailInput,
  EmailSendResult,
  EmailType,
  WelcomeEmailInput,
  WithdrawalSuccessEmailInput,
} from './email.types.js';
import { formatNaira, maskAccountLast4 } from './format.js';
import { DeliveryCompletedEmail } from './templates/DeliveryCompletedEmail.js';
import { WelcomeEmail } from './templates/WelcomeEmail.js';
import { WithdrawalSuccessEmail } from './templates/WithdrawalSuccessEmail.js';
import { VerificationOtpEmail } from './templates/VerificationOtpEmail.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STALE_PENDING_MS = 5 * 60 * 1000;

let cachedResend: { apiKey: string; client: Resend } | null = null;

function getResendClient(apiKey: string): Resend {
  if (!cachedResend || cachedResend.apiKey !== apiKey) {
    cachedResend = { apiKey, client: new Resend(apiKey) };
  }
  return cachedResend.client;
}

interface DbError {
  code?: string;
  message?: string;
}

interface EmailLogRow {
  id: string;
  status: string;
  attempts: number;
  updated_at: string;
}

interface UntypedUpdateChain
  extends PromiseLike<{ data: unknown; error: DbError | null }> {
  eq: (column: string, value: unknown) => UntypedUpdateChain;
  select: (columns: string) => {
    maybeSingle: () => Promise<{
      data: { id: string } | null;
      error: DbError | null;
    }>;
  };
}

interface UntypedEmailLogsClient {
  insert: (values: Record<string, unknown>) => {
    select: (columns: string) => {
      single: () => Promise<{
        data: { id: string } | null;
        error: DbError | null;
      }>;
    };
  };
  select: (columns: string) => {
    eq: (column: string, value: unknown) => {
      maybeSingle: () => Promise<{
        data: EmailLogRow | null;
        error: DbError | null;
      }>;
    };
  };
  update: (values: Record<string, unknown>) => UntypedUpdateChain;
}

// Narrow helper until database.types.ts is regenerated with email_logs
function emailLogsTable(): UntypedEmailLogsClient {
  return (
    supabaseAdmin as unknown as {
      from: (table: string) => UntypedEmailLogsClient;
    }
  ).from('email_logs');
}

interface DispatchParams {
  eventKey: string;
  emailType: EmailType;
  recipientUserId?: string | null;
  to: string;
  subject: string;
  react: ReactElement;
  metadata?: Record<string, unknown>;
}

async function claimEmailLog(params: DispatchParams): Promise<
  | { claimed: true; logId: string | null; dbTracking: boolean }
  | { claimed: false; reason: string }
> {
  const nowIso = new Date().toISOString();

  const { data: inserted, error: insertErr } = await emailLogsTable()
    .insert({
      event_key: params.eventKey,
      email_type: params.emailType,
      recipient_user_id: params.recipientUserId ?? null,
      recipient_email: params.to,
      status: 'PENDING',
      metadata: params.metadata ?? {},
      attempts: 1,
      updated_at: nowIso,
    })
    .select('id')
    .single();

  if (!insertErr && inserted) {
    return {
      claimed: true,
      logId: inserted.id,
      dbTracking: true,
    };
  }

  if (insertErr?.code === '23505') {
    const { data: existing } = await emailLogsTable()
      .select('id, status, attempts, updated_at')
      .eq('event_key', params.eventKey)
      .maybeSingle();

    if (!existing) {
      return { claimed: false, reason: 'duplicate_conflict' };
    }

    if (existing.status === 'SENT') {
      return { claimed: false, reason: 'already_sent' };
    }

    const updatedMs = new Date(existing.updated_at).getTime();
    const isFreshPending =
      existing.status === 'PENDING' &&
      !Number.isNaN(updatedMs) &&
      Date.now() - updatedMs < STALE_PENDING_MS;

    if (isFreshPending) {
      return { claimed: false, reason: 'in_flight' };
    }

    const { data: reclaimed } = await emailLogsTable()
      .update({
        status: 'PENDING',
        attempts: (existing.attempts ?? 1) + 1,
        error_message: null,
        updated_at: nowIso,
      })
      .eq('id', existing.id)
      .eq('status', existing.status)
      .eq('updated_at', existing.updated_at)
      .select('id')
      .maybeSingle();

    if (!reclaimed) {
      return { claimed: false, reason: 'retry_claimed_elsewhere' };
    }

    return { claimed: true, logId: existing.id, dbTracking: true };
  }

  logger.warn(
    { err: insertErr, eventKey: params.eventKey },
    'email_logs insert failed; proceeding without DB dedup'
  );
  return { claimed: true, logId: null, dbTracking: false };
}

async function sendOnce(params: DispatchParams): Promise<EmailSendResult> {
  const config = getEmailConfig();
  const normalizedTo = (params.to || '').trim().toLowerCase();

  if (!normalizedTo || !EMAIL_RE.test(normalizedTo)) {
    logger.warn(
      { eventKey: params.eventKey, emailType: params.emailType },
      'Skipping email: missing or invalid recipient address'
    );
    return { ok: true, skipped: true, reason: 'invalid_email' };
  }

  if (!config.enabled || !config.apiKey) {
    logger.warn(
      { eventKey: params.eventKey, emailType: params.emailType },
      'RESEND_API_KEY not configured; skipping email send'
    );
    return { ok: true, skipped: true, reason: 'email_disabled' };
  }

  const claim = await claimEmailLog({ ...params, to: normalizedTo });
  if (!claim.claimed) {
    return { ok: true, skipped: true, reason: claim.reason };
  }

  try {
    const [html, text] = await Promise.all([
      render(params.react),
      render(params.react, { plainText: true }),
    ]);

    const resend = getResendClient(config.apiKey);
    const { data, error } = await resend.emails.send({
      from: config.from,
      to: [normalizedTo],
      subject: params.subject,
      html,
      text,
      headers: {
        'X-Entity-Ref-ID': params.eventKey,
      },
    });

    if (error || !data?.id) {
      const errMsg = error?.message || 'Resend returned empty message id';
      if (claim.dbTracking && claim.logId) {
        await emailLogsTable()
          .update({
            status: 'FAILED',
            error_message: errMsg.slice(0, 500),
            updated_at: new Date().toISOString(),
          })
          .eq('id', claim.logId);
      }
      logger.error(
        { err: error, eventKey: params.eventKey, emailType: params.emailType },
        'Failed to send transactional email via Resend'
      );
      return { ok: false, error: errMsg };
    }

    if (claim.dbTracking && claim.logId) {
      await emailLogsTable()
        .update({
          status: 'SENT',
          resend_message_id: data.id,
          sent_at: new Date().toISOString(),
          error_message: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', claim.logId);
    }

    return { ok: true, messageId: data.id };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    if (claim.dbTracking && claim.logId) {
      await emailLogsTable()
        .update({
          status: 'FAILED',
          error_message: errMsg.slice(0, 500),
          updated_at: new Date().toISOString(),
        })
        .eq('id', claim.logId);
    }
    logger.error(
      { err, eventKey: params.eventKey, emailType: params.emailType },
      'Unexpected error sending transactional email'
    );
    return { ok: false, error: errMsg };
  }
}

export const emailService = {
  async sendWelcomeEmail(input: WelcomeEmailInput): Promise<EmailSendResult> {
    const { supportEmail } = getEmailConfig();
    return sendOnce({
      eventKey: `welcome:${input.userId}`,
      emailType: 'WELCOME',
      recipientUserId: input.userId,
      to: input.to,
      subject: 'Welcome to Senddly',
      metadata: { role: input.role },
      react: (
        <WelcomeEmail
          fullName={input.fullName}
          role={input.role}
          supportEmail={supportEmail}
        />
      ),
    });
  },

  async sendWithdrawalSuccessEmail(
    input: WithdrawalSuccessEmailInput
  ): Promise<EmailSendResult> {
    const { supportEmail } = getEmailConfig();
    const amountLabel = formatNaira(input.amountNgn);
    return sendOnce({
      eventKey: `withdrawal:${input.reference}`,
      emailType: 'WITHDRAWAL_SUCCESS',
      recipientUserId: input.userId ?? null,
      to: input.to,
      subject: `Payout confirmed — ${amountLabel}`,
      metadata: {
        reference: input.reference,
        bankName: input.bankName,
        accountLast4: maskAccountLast4(input.accountNumber),
        amountNgn: input.amountNgn,
      },
      react: (
        <WithdrawalSuccessEmail
          fullName={input.fullName}
          amountNgn={input.amountNgn}
          bankName={input.bankName}
          accountNumber={input.accountNumber}
          accountHolderName={input.accountHolderName}
          reference={input.reference}
          transferFeeNgn={input.transferFeeNgn}
          completedAtIso={input.completedAtIso}
          supportEmail={supportEmail}
        />
      ),
    });
  },

  async sendDeliveryCompletedEmail(
    input: DeliveryCompletedEmailInput
  ): Promise<EmailSendResult> {
    const { supportEmail } = getEmailConfig();
    return sendOnce({
      eventKey: `delivery_completed:${input.deliveryId}`,
      emailType: 'DELIVERY_COMPLETED',
      recipientUserId: input.senderUserId ?? null,
      to: input.to,
      subject: `Delivery completed — ${input.trackingCode}`,
      metadata: {
        deliveryId: input.deliveryId,
        trackingCode: input.trackingCode,
        totalAmountNgn: input.totalAmountNgn,
      },
      react: (
        <DeliveryCompletedEmail
          senderName={input.senderName}
          trackingCode={input.trackingCode}
          totalAmountNgn={input.totalAmountNgn}
          pickupAddress={input.pickupAddress}
          dropoffAddress={input.dropoffAddress}
          recipientName={input.recipientName}
          vehicleClass={input.vehicleClass}
          deliveryMode={input.deliveryMode}
          riderName={input.riderName}
          distanceKm={input.distanceKm}
          paymentMethod={input.paymentMethod}
          completedAtIso={input.completedAtIso}
          supportEmail={supportEmail}
        />
      ),
    });
  },
  async sendAuthOtpEmail(input: AuthOtpEmailInput): Promise<EmailSendResult> {
    const { supportEmail } = getEmailConfig();
    const subjectMap: Record<AuthOtpEmailInput['purpose'], string> = {
      signup: `${input.otp} is your Senddly verification code`,
      recovery: `${input.otp} is your Senddly password reset code`,
      magiclink: `${input.otp} is your Senddly sign-in code`,
      email_change: `${input.otp} confirms your Senddly email change`,
      reauthentication: `${input.otp} is your Senddly security code`,
      invite: `${input.otp} is your Senddly invite code`,
    };

    // Pass recipientUserId: null because auth.users may not exist in public.users yet during signup.
    // Never include the OTP code inside metadata or logs.
    return sendOnce({
      eventKey: input.eventKey,
      emailType: 'AUTH_OTP',
      recipientUserId: null,
      to: input.to,
      subject: subjectMap[input.purpose],
      metadata: {
        purpose: input.purpose,
        authUserId: input.authUserId ?? null,
      },
      react: (
        <VerificationOtpEmail
          firstName={input.firstName}
          otp={input.otp}
          purpose={input.purpose}
          supportEmail={supportEmail}
        />
      ),
    });
  },
};
