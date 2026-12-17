import { supabaseAdmin } from '../config/supabase.js';
import { logger } from '../config/logger.js';

interface PushPayload {
  userId: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export async function sendPushNotification({
  userId,
  title,
  body,
  data,
}: PushPayload): Promise<void> {
  try {
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('expo_push_token')
      .eq('id', userId)
      .single();

    const token = user?.expo_push_token;
    if (!token || !token.startsWith('ExponentPushToken')) return;

    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: token,
        sound: 'default',
        title,
        body,
        data: data ?? {},
        priority: 'high',
      }),
    });
  } catch (err) {
    logger.error({ err, userId }, 'Failed to send Expo push notification');
  }
}