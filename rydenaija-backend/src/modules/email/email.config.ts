export interface EmailConfig {
  apiKey: string | null;
  from: string;
  supportEmail: string;
  brandName: string;
  enabled: boolean;
}

export function getEmailConfig(): EmailConfig {
  const apiKey = process.env.RESEND_API_KEY?.trim() || null;
  const from = process.env.EMAIL_FROM?.trim() || 'Senddly <no-reply@senddly.com>';
  const supportEmail = process.env.EMAIL_SUPPORT?.trim() || 'support@senddly.com';

  return {
    apiKey,
    from,
    supportEmail,
    brandName: 'Senddly',
    enabled: Boolean(apiKey),
  };
}
