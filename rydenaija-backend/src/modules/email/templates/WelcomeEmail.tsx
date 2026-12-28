import { Heading, Section, Text } from '@react-email/components';
import { firstNameOf } from '../format.js';
import type { UserEmailRole } from '../email.types.js';
import { NumberedStep, StatusPill } from './components.js';
import { EmailLayout } from './EmailLayout.js';
import { theme } from './theme.js';

export interface WelcomeEmailProps {
  fullName: string;
  role: UserEmailRole;
  supportEmail: string;
}

export function WelcomeEmail({ fullName, role, supportEmail }: WelcomeEmailProps) {
  const firstName = firstNameOf(fullName);
  const normalizedRole = String(role || 'SENDER').toUpperCase();
  const isSupplySide = normalizedRole === 'RIDER' || normalizedRole === 'FLEET_OWNER';

  const roleLabel =
    normalizedRole === 'RIDER'
      ? 'Rider Account'
      : normalizedRole === 'FLEET_OWNER'
        ? 'Fleet Account'
        : normalizedRole === 'MERCHANT'
          ? 'Merchant Account'
          : 'Sender Account';

  const steps = isSupplySide
    ? [
        {
          title: 'Complete verification',
          description:
            'Finish your identity and vehicle checks in Settings so you can start accepting trips.',
        },
        {
          title: 'Link your payout bank',
          description:
            'Save a verified Nigerian bank account for instant wallet withdrawals once you earn.',
        },
        {
          title: 'Go online and accept dispatches',
          description:
            'Bid on nearby Express and Shared deliveries directly from your rider dashboard.',
        },
      ]
    : [
        {
          title: 'Verify your identity',
          description:
            'Complete NIN verification inside Settings to unlock smooth payouts, refunds, and dispatch safety.',
        },
        {
          title: 'Request your first delivery',
          description:
            'Choose Direct Express or Shared Smart Batch, set your offer, and compare rider bids live.',
        },
        {
          title: 'Track every drop-off in real time',
          description:
            'We will send a crisp receipt straight to this inbox the moment each delivery is completed.',
        },
      ];

  return (
    <EmailLayout
      previewText={`Welcome to Senddly, ${firstName}. Your ${roleLabel.toLowerCase()} is ready.`}
      supportEmail={supportEmail}
    >
      <Section style={{ marginBottom: '18px' }}>
        <StatusPill label={roleLabel} tone="neutral" />
      </Section>

      <Heading
        as="h1"
        style={{
          margin: '0 0 12px 0',
          fontSize: '24px',
          lineHeight: '30px',
          fontWeight: 700,
          letterSpacing: '-0.025em',
          color: theme.obsidian,
        }}
      >
        Welcome to Senddly, {firstName}.
      </Heading>

      <Text
        style={{
          margin: '0 0 22px 0',
          fontSize: '14.5px',
          lineHeight: '22px',
          color: theme.textBody,
        }}
      >
        {isSupplySide
          ? 'Your account is set up. Here is how to get on the road and start earning with transparent dispatch payouts.'
          : 'Your account is ready. Whether you are sending a single parcel or managing daily merchant dispatches, Senddly keeps pickup to drop-off clear and accountable.'}
      </Text>

      <Section
        style={{
          border: `1px solid ${theme.border}`,
          borderRadius: '12px',
          padding: '4px 18px',
        }}
      >
        {steps.map((step, i) => (
          <NumberedStep
            key={step.title}
            index={String(i + 1)}
            title={step.title}
            description={step.description}
            isLast={i === steps.length - 1}
          />
        ))}
      </Section>
    </EmailLayout>
  );
}
