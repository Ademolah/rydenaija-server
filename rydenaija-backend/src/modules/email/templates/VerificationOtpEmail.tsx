import { Heading, Section, Text } from '@react-email/components';
import type { AuthOtpPurpose } from '../email.types.js';
import { firstNameOf } from '../format.js';
import { StatusPill } from './components.js';
import { EmailLayout } from './EmailLayout.js';
import { theme } from './theme.js';

export interface VerificationOtpEmailProps {
  firstName?: string | null;
  otp: string;
  purpose: AuthOtpPurpose;
  supportEmail: string;
}

function getPurposeCopy(purpose: AuthOtpPurpose): {
  pill: string;
  heading: string;
  body: string;
  codeLabel: string;
  preview: string;
} {
  switch (purpose) {
    case 'recovery':
      return {
        pill: 'Password Reset',
        heading: 'Reset your password',
        body: 'Enter this 6-digit code inside the Senddly app to reset your password.',
        codeLabel: 'Reset code',
        preview: 'Your Senddly password reset code',
      };
    case 'magiclink':
      return {
        pill: 'Sign-In Code',
        heading: 'Your sign-in code',
        body: 'Enter this one-time code inside the Senddly app to sign in securely.',
        codeLabel: 'Sign-in code',
        preview: 'Your Senddly sign-in code',
      };
    case 'email_change':
      return {
        pill: 'Email Update',
        heading: 'Confirm your email change',
        body: 'Enter this verification code inside the Senddly app to confirm this email address update.',
        codeLabel: 'Confirmation code',
        preview: 'Confirm your Senddly email change',
      };
    case 'reauthentication':
      return {
        pill: 'Security Check',
        heading: 'Confirm this action',
        body: 'Enter this one-time security code inside the Senddly app to continue.',
        codeLabel: 'Security code',
        preview: 'Your Senddly security code',
      };
    case 'invite':
      return {
        pill: 'Account Invite',
        heading: 'Activate your account',
        body: 'Enter this verification code inside the Senddly app to activate your invited account.',
        codeLabel: 'Verification code',
        preview: 'Your Senddly invite code',
      };
    case 'signup':
    default:
      return {
        pill: 'Verify Email',
        heading: 'Verify your email address',
        body: 'Enter this 6-digit verification code in the Senddly app to finish creating your account.',
        codeLabel: 'Verification code',
        preview: 'Your Senddly email verification code',
      };
  }
}

export function VerificationOtpEmail({
  firstName,
  otp,
  purpose,
  supportEmail,
}: VerificationOtpEmailProps) {
  const greetingName = firstName?.trim() ? firstNameOf(firstName) : 'there';
  const copy = getPurposeCopy(purpose);

  return (
    <EmailLayout
      previewText={`${copy.preview}: ${otp}`}
      supportEmail={supportEmail}
      footerNote="If you did not request this code, you can safely ignore this email. Never share verification codes with anyone, including Senddly staff."
    >
      <Section style={{ marginBottom: '18px' }}>
        <StatusPill label={copy.pill} tone="neutral" />
      </Section>

      <Heading
        as="h1"
        style={{
          margin: '0 0 10px 0',
          fontSize: '23px',
          lineHeight: '29px',
          fontWeight: 700,
          letterSpacing: '-0.025em',
          color: theme.obsidian,
        }}
      >
        {copy.heading}
      </Heading>

      <Text
        style={{
          margin: 0,
          fontSize: '14.5px',
          lineHeight: '22px',
          color: theme.textBody,
        }}
      >
        Hi {greetingName}, {copy.body.charAt(0).toLowerCase() + copy.body.slice(1)}
      </Text>

      <Section
        style={{
          backgroundColor: theme.bgSubtle,
          border: `1px solid ${theme.border}`,
          borderRadius: '12px',
          padding: '22px 20px',
          marginTop: '22px',
          marginBottom: '20px',
          textAlign: 'center',
        }}
      >
        <Text
          style={{
            margin: '0 0 8px 0',
            fontSize: '11px',
            fontWeight: 600,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: theme.textMuted,
          }}
        >
          {copy.codeLabel}
        </Text>
        <Text
          style={{
            margin: 0,
            paddingLeft: '0.26em',
            fontSize: '34px',
            lineHeight: '42px',
            fontWeight: 700,
            letterSpacing: '0.26em',
            color: theme.obsidian,
            fontVariantNumeric: 'tabular-nums',
            fontFamily:
              "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
          }}
        >
          {otp}
        </Text>
      </Section>

      <Text
        style={{
          margin: 0,
          fontSize: '13px',
          lineHeight: '20px',
          color: theme.textMuted,
        }}
      >
        This one-time code expires shortly. If it stops working, tap Resend code in the app to request a fresh one.
      </Text>
    </EmailLayout>
  );
}
