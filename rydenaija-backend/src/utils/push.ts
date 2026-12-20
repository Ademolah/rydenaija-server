import { supabaseAdmin } from '../config/supabase.js';
import { logger } from '../config/logger.js';

interface PushPayload {
  userId: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

interface ExpoPushTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: {
    error?: string;
    [key: string]: unknown;
  };
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_TOKEN_PATTERN = /^Expo(nent)?PushToken\[.+\]$/;

export async function sendPushNotification({
  userId,
  title,
  body,
  data,
}: PushPayload): Promise<void> {
  try {
    const { data: user, error: fetchError } = await supabaseAdmin
      .from('users')
      .select('expo_push_token')
      .eq('id', userId)
      .maybeSingle();

    if (fetchError) {
      logger.error({ err: fetchError, userId }, 'Failed to fetch expo_push_token');
      return;
    }

    const token = user?.expo_push_token?.trim();
    if (!token || !EXPO_TOKEN_PATTERN.test(token)) {
      logger.debug({ userId }, 'Skipping push notification: no valid Expo token');
      return;
    }

    const response = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-Encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: token,
        sound: 'default',
        title,
        body,
        data: data ?? {},
        priority: 'high',
        channelId: 'dispatch-alerts',
      }),
    });

    const rawBody = await response.text();
    if (!response.ok) {
      logger.error(
        { userId, status: response.status, body: rawBody },
        'Expo push API returned non-2xx status'
      );
      return;
    }

    let parsed: { data?: ExpoPushTicket | ExpoPushTicket[]; errors?: unknown[] } | null = null;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      logger.warn({ userId, body: rawBody }, 'Expo push API returned non-JSON body');
      return;
    }

    if (parsed?.errors && parsed.errors.length > 0) {
      logger.error({ userId, errors: parsed.errors }, 'Expo push request-level errors');
      return;
    }

    const ticket = Array.isArray(parsed?.data) ? parsed.data[0] : parsed?.data;
    if (ticket?.status === 'error') {
      logger.warn(
        { userId, ticketError: ticket.details?.error, message: ticket.message },
        'Expo push ticket returned error'
      );

      if (ticket.details?.error === 'DeviceNotRegistered') {
        await supabaseAdmin
          .from('users')
          .update({ expo_push_token: null })
          .eq('id', userId)
          .eq('expo_push_token', token);
      }
      return;
    }

    logger.debug({ userId, ticketId: ticket?.id }, 'Expo push ticket accepted');
  } catch (err) {
    logger.error({ err, userId }, 'Failed to send Expo push notification');
  }
}