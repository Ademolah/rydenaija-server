import { Heading, Section, Text } from '@react-email/components';
import {
  firstNameOf,
  formatLagosDateTime,
  formatNaira,
  maskAccountLast4,
} from '../format.js';
import { DetailCard, DetailRow, HeroAmount, StatusPill } from './components.js';
import { EmailLayout } from './EmailLayout.js';
import { theme } from './theme.js';

export interface WithdrawalSuccessEmailProps {
  fullName: string;
  amountNgn: number;
  bankName: string;
  accountNumber: string;
  accountHolderName: string;
  reference: string;
  transferFeeNgn?: number | null;
  completedAtIso?: string;
  supportEmail: string;
}

export function WithdrawalSuccessEmail({
  fullName,
  amountNgn,
  bankName,
  accountNumber,
  accountHolderName,
  reference,
  transferFeeNgn,
  completedAtIso,
  supportEmail,
}: WithdrawalSuccessEmailProps) {
  const firstName = firstNameOf(fullName);
  const amountFormatted = formatNaira(amountNgn);
  const maskedAccount = maskAccountLast4(accountNumber);
  const processedAt = formatLagosDateTime(completedAtIso);

  return (
    <EmailLayout
      previewText={`${amountFormatted} transferred to ${bankName} (${maskedAccount}).`}
      supportEmail={supportEmail}
      footerNote="If you did not authorize this withdrawal, reply to our support email immediately with the reference below."
    >
      <Section style={{ marginBottom: '18px' }}>
        <StatusPill label="Transferred" tone="success" />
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
        Your payout is complete
      </Heading>

      <Text
        style={{
          margin: 0,
          fontSize: '14.5px',
          lineHeight: '22px',
          color: theme.textBody,
        }}
      >
        Hi {firstName}, we have completed your withdrawal from your Senddly wallet to your saved bank account.
      </Text>

      <HeroAmount label="Amount sent" amount={amountFormatted} />

      <DetailCard title="Payout details">
        <DetailRow label="Destination bank" value={bankName} />
        <DetailRow label="Account" value={maskedAccount} mono />
        <DetailRow label="Account name" value={accountHolderName} />
        {typeof transferFeeNgn === 'number' && transferFeeNgn > 0 ? (
          <DetailRow label="Transfer fee" value={formatNaira(transferFeeNgn)} />
        ) : null}
        <DetailRow label="Date & time" value={processedAt} />
        <DetailRow label="Reference" value={reference} mono isLast />
      </DetailCard>

      <Text
        style={{
          margin: '16px 0 0 0',
          fontSize: '13px',
          lineHeight: '20px',
          color: theme.textMuted,
        }}
      >
        Most Nigerian banks reflect transfers within a few minutes. Depending on interbank clearing windows, occasional bank posting delays may occur.
      </Text>
    </EmailLayout>
  );
}
