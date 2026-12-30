import { supabaseAdmin } from '../config/supabase.js';
import { logger } from '../config/logger.js';

interface PushPayload {
  userId: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  channelId?: string;
  priority?: 'default' | 'normal' | 'high';
  sound?: string | null;
  ttl?: number;
  interruptionLevel?: 'active' | 'passive' | 'time-sensitive' | 'critical';
  mutableContent?: boolean;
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
  channelId = 'dispatch-alerts-v2',
  priority = 'high',
  sound = 'default',
  ttl,
  interruptionLevel,
  mutableContent,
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
      logger.info({ userId, channelId }, 'Skipping push notification: no valid Expo token');
      return;
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Accept-Encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    };
    const expoAccessToken = process.env.EXPO_ACCESS_TOKEN?.trim();
    if (expoAccessToken) {
      headers.Authorization = `Bearer ${expoAccessToken}`;
    }

    const message: Record<string, unknown> = {
      to: token,
      sound,
      title,
      body,
      data: data ?? {},
      priority,
      channelId,
    };
    if (typeof ttl === 'number') {
      message.ttl = ttl;
    }
    if (interruptionLevel) {
      message.interruptionLevel = interruptionLevel;
    }
    if (typeof mutableContent === 'boolean') {
      message.mutableContent = mutableContent;
    }

    const response = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(message),
    });

    const rawBody = await response.text();
    if (!response.ok) {
      logger.error(
        { userId, channelId, status: response.status, body: rawBody },
        'Expo push API returned non-2xx status'
      );
      return;
    }

    let parsed: { data?: ExpoPushTicket | ExpoPushTicket[]; errors?: unknown[] } | null = null;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      logger.warn({ userId, channelId, body: rawBody }, 'Expo push API returned non-JSON body');
      return;
    }

    if (parsed?.errors && parsed.errors.length > 0) {
      logger.error({ userId, channelId, errors: parsed.errors }, 'Expo push request-level errors');
      return;
    }

    const ticket = Array.isArray(parsed?.data) ? parsed.data[0] : parsed?.data;
    if (ticket?.status === 'error') {
      logger.warn(
        { userId, channelId, ticketError: ticket.details?.error, message: ticket.message },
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

    logger.info({ userId, channelId, ticketId: ticket?.id }, 'Expo push ticket accepted');
  } catch (err) {
    logger.error({ err, userId, channelId }, 'Failed to send Expo push notification');
  }
}