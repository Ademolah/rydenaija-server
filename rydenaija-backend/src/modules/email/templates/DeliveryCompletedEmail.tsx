import { Heading, Section, Text } from '@react-email/components';
import {
  firstNameOf,
  formatDeliveryModeLabel,
  formatLagosDateTime,
  formatNaira,
  formatPaymentMethodLabel,
  formatVehicleLabel,
} from '../format.js';
import {
  DetailCard,
  DetailRow,
  HeroAmount,
  RouteSummary,
  StatusPill,
} from './components.js';
import { EmailLayout } from './EmailLayout.js';
import { theme } from './theme.js';

export interface DeliveryCompletedEmailProps {
  senderName: string;
  trackingCode: string;
  totalAmountNgn: number;
  pickupAddress: string;
  dropoffAddress: string;
  recipientName: string;
  vehicleClass: string;
  deliveryMode: string;
  riderName?: string | null;
  distanceKm?: number | null;
  paymentMethod?: string | null;
  completedAtIso?: string;
  supportEmail: string;
}

export function DeliveryCompletedEmail({
  senderName,
  trackingCode,
  totalAmountNgn,
  pickupAddress,
  dropoffAddress,
  recipientName,
  vehicleClass,
  deliveryMode,
  riderName,
  distanceKm,
  paymentMethod,
  completedAtIso,
  supportEmail,
}: DeliveryCompletedEmailProps) {
  const firstName = firstNameOf(senderName);
  const amountFormatted = formatNaira(totalAmountNgn);
  const deliveredAt = formatLagosDateTime(completedAtIso);

  return (
    <EmailLayout
      previewText={`Delivery ${trackingCode} completed. Receipt total: ${amountFormatted}.`}
      supportEmail={supportEmail}
    >
      <Section style={{ marginBottom: '18px' }}>
        <StatusPill label="Delivered" tone="success" />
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
        Delivery completed
      </Heading>

      <Text
        style={{
          margin: 0,
          fontSize: '14.5px',
          lineHeight: '22px',
          color: theme.textBody,
        }}
      >
        Hi {firstName}, your shipment has been delivered safely. Keep this receipt for your records.
      </Text>

      <HeroAmount label="Total fare" amount={amountFormatted} />

      <RouteSummary
        pickupAddress={pickupAddress}
        dropoffAddress={dropoffAddress}
      />

      <DetailCard title="Trip summary">
        <DetailRow label="Tracking code" value={trackingCode} mono />
        <DetailRow label="Recipient" value={recipientName} />
        {riderName ? <DetailRow label="Rider" value={riderName} /> : null}
        <DetailRow label="Vehicle" value={formatVehicleLabel(vehicleClass)} />
        <DetailRow label="Service" value={formatDeliveryModeLabel(deliveryMode)} />
        {typeof distanceKm === 'number' && distanceKm > 0 ? (
          <DetailRow label="Distance" value={`${distanceKm.toFixed(1)} km`} />
        ) : null}
        <DetailRow label="Payment" value={formatPaymentMethodLabel(paymentMethod)} />
        <DetailRow label="Completed" value={deliveredAt} isLast />
      </DetailCard>
    </EmailLayout>
  );
}
