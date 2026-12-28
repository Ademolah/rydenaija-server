import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { logger } from '../../config/logger.js';
import { emailService } from './email.service.js';
import type { AuthOtpPurpose } from './email.types.js';

const WEBHOOK_TOLERANCE_SECONDS = 300;

const authEmailHookSchema = z.object({
  user: z.object({
    id: z.string().optional(),
    email: z.string().email().optional(),
    new_email: z.string().email().optional(),
    user_metadata: z.record(z.unknown()).optional(),
  }),
  email_data: z.object({
    token: z.string().optional(),
    token_hash: z.string().optional(),
    token_new: z.string().optional(),
    token_hash_new: z.string().optional(),
    redirect_to: z.string().optional(),
    email_action_type: z.string().min(1),
    site_url: z.string().optional(),
  }),
});

function decodeHookSecret(rawSecret: string): Buffer {
  let cleaned = rawSecret.trim();
  if (cleaned.startsWith('v1,')) {
    cleaned = cleaned.slice(3);
  }
  if (cleaned.startsWith('whsec_')) {
    cleaned = cleaned.slice(6);
  }
  return Buffer.from(cleaned, 'base64');
}

function verifyStandardWebhookSignature(params: {
  rawBody: Buffer;
  webhookId: string;
  webhookTimestamp: string;
  webhookSignature: string;
  secret: string;
}): boolean {
  const ts = Number(params.webhookTimestamp);
  if (!Number.isFinite(ts) || !Number.isInteger(ts)) {
    return false;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - ts) > WEBHOOK_TOLERANCE_SECONDS) {
    return false;
  }

  const secretBytes = decodeHookSecret(params.secret);
  if (secretBytes.length === 0) {
    return false;
  }

  const signedContent = `${params.webhookId}.${params.webhookTimestamp}.${params.rawBody.toString('utf8')}`;
  const expectedDigest = crypto
    .createHmac('sha256', secretBytes)
    .update(signedContent)
    .digest();

  const candidates = params.webhookSignature.trim().split(/\s+/);
  for (const entry of candidates) {
    const commaIdx = entry.indexOf(',');
    if (commaIdx === -1) continue;
    const version = entry.slice(0, commaIdx);
    const sigBase64 = entry.slice(commaIdx + 1);
    if (version !== 'v1' || !sigBase64) continue;

    let candidateDigest: Buffer;
    try {
      candidateDigest = Buffer.from(sigBase64, 'base64');
    } catch {
      continue;
    }

    if (
      candidateDigest.length === expectedDigest.length &&
      crypto.timingSafeEqual(candidateDigest, expectedDigest)
    ) {
      return true;
    }
  }

  return false;
}

function extractFirstName(meta?: Record<string, unknown>): string | null {
  if (!meta) return null;
  if (typeof meta.first_name === 'string' && meta.first_name.trim()) {
    return meta.first_name.trim();
  }
  if (typeof meta.full_name === 'string' && meta.full_name.trim()) {
    return meta.full_name.trim().split(/\s+/)[0] || null;
  }
  return null;
}

function normalizeActionPurpose(actionType: string): AuthOtpPurpose | null {
  switch (actionType) {
    case 'signup':
    case 'recovery':
    case 'magiclink':
    case 'email_change':
    case 'reauthentication':
    case 'invite':
      return actionType;
    default:
      return null;
  }
}

export const handleSupabaseAuthEmailHook = async (
  req: Request,
  res: Response
): Promise<void> => {
  const hookSecret = process.env.SUPABASE_AUTH_HOOK_SECRET?.trim();
  if (!hookSecret) {
    logger.error('SUPABASE_AUTH_HOOK_SECRET is not configured');
    res.status(500).json({
      error: {
        http_code: 500,
        message: 'Auth email hook is not configured',
      },
    });
    return;
  }

  if (!req.rawBody || !Buffer.isBuffer(req.rawBody)) {
    res.status(400).json({
      error: {
        http_code: 400,
        message: 'Missing raw webhook body',
      },
    });
    return;
  }

  const webhookId = String(req.headers['webhook-id'] ?? '').trim();
  const webhookTimestamp = String(req.headers['webhook-timestamp'] ?? '').trim();
  const webhookSignature = String(req.headers['webhook-signature'] ?? '').trim();

  if (!webhookId || !webhookTimestamp || !webhookSignature) {
    res.status(401).json({
      error: {
        http_code: 401,
        message: 'Missing webhook signature headers',
      },
    });
    return;
  }

  const isValid = verifyStandardWebhookSignature({
    rawBody: req.rawBody,
    webhookId,
    webhookTimestamp,
    webhookSignature,
    secret: hookSecret,
  });

  if (!isValid) {
    logger.warn({ ip: req.ip, webhookId }, 'Rejected Supabase auth email hook with invalid signature');
    res.status(401).json({
      error: {
        http_code: 401,
        message: 'Invalid webhook signature',
      },
    });
    return;
  }

  const parsed = authEmailHookSchema.safeParse(req.body);
  if (!parsed.success) {
    logger.warn({ webhookId }, 'Rejected malformed Supabase auth email hook payload');
    res.status(400).json({
      error: {
        http_code: 400,
        message: 'Invalid auth email payload',
      },
    });
    return;
  }

  const { user, email_data: emailData } = parsed.data;
  const purpose = normalizeActionPurpose(emailData.email_action_type);
  if (!purpose) {
    logger.warn(
      { webhookId, actionType: emailData.email_action_type },
      'Ignoring unsupported Supabase auth email action type'
    );
    res.status(200).json({});
    return;
  }

  const firstName = extractFirstName(user.user_metadata);
  const deliveries: Array<{ eventKey: string; to: string; otp: string }> = [];

  if (purpose === 'email_change') {
    // Note: If Secure Email Change (double confirmation) is enabled in Supabase Auth,
    // verify once in staging that token/token_new map to the expected address.
    const currentEmail = user.email?.trim() || '';
    const newEmail = user.new_email?.trim() || '';
    const tokenCurrent = emailData.token?.trim() || '';
    const tokenNew = emailData.token_new?.trim() || '';

    if (newEmail && tokenNew && currentEmail && tokenCurrent) {
      deliveries.push({
        eventKey: `auth_hook:${webhookId}:current`,
        to: currentEmail,
        otp: tokenCurrent,
      });
      deliveries.push({
        eventKey: `auth_hook:${webhookId}:new`,
        to: newEmail,
        otp: tokenNew,
      });
    } else if (newEmail && tokenCurrent) {
      deliveries.push({
        eventKey: `auth_hook:${webhookId}`,
        to: newEmail,
        otp: tokenCurrent,
      });
    } else if (currentEmail && tokenCurrent) {
      deliveries.push({
        eventKey: `auth_hook:${webhookId}`,
        to: currentEmail,
        otp: tokenCurrent,
      });
    }
  } else {
    const to = user.email?.trim() || '';
    const otp = emailData.token?.trim() || '';
    if (to && otp) {
      deliveries.push({
        eventKey: `auth_hook:${webhookId}`,
        to,
        otp,
      });
    }
  }

  if (deliveries.length === 0) {
    logger.warn(
      { webhookId, purpose },
      'Supabase auth email hook payload missing recipient email or OTP token'
    );
    res.status(400).json({
      error: {
        http_code: 400,
        message: 'Missing recipient email or OTP token',
      },
    });
    return;
  }

  for (const item of deliveries) {
    const result = await emailService.sendAuthOtpEmail({
      eventKey: item.eventKey,
      authUserId: user.id ?? null,
      to: item.to,
      firstName,
      otp: item.otp,
      purpose,
    });

    if (!result.ok || result.reason === 'email_disabled' || result.reason === 'invalid_email') {
      logger.error(
        { webhookId, purpose, reason: result.reason ?? result.error },
        'Failed to dispatch Supabase auth OTP email via Resend'
      );
      res.status(500).json({
        error: {
          http_code: 500,
          message: 'Failed to send authentication email',
        },
      });
      return;
    }
  }

  res.status(200).json({});
};
