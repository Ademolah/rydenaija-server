import {
  Body,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Row,
  Section,
  Text,
} from '@react-email/components';
import { firstNameOf } from '../format.js';
import type { UserEmailRole } from '../email.types.js';

export interface WelcomeEmailProps {
  fullName: string;
  role: UserEmailRole;
  supportEmail: string;
  ctaUrl?: string;
}

interface StepItem {
  title: string;
  description: string;
}

interface RoleConfig {
  eyebrow: string;
  previewLabel: string;
  accountType: string;
  statusLabel: string;
  lead: string;
  steps: StepItem[];
  noticeLead: string;
  noticeBody: string;
  ctaLabel: string;
}

const SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO =
  "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, Courier, monospace";

function getRoleConfig(normalizedRole: string): RoleConfig {
  switch (normalizedRole) {
    case 'RIDER':
      return {
        eyebrow: 'Account activated / Rider',
        previewLabel: 'rider account',
        accountType: 'Rider',
        statusLabel: 'Onboarding',
        lead: 'Your Senddly rider account is created. Complete onboarding, register your vehicle or bicycle details, and go online once operations review is cleared.',
        steps: [
          {
            title: 'Complete verification and guarantor details',
            description:
              'Submit your identity details and at least one verifiable guarantor contact inside the app.',
          },
          {
            title: 'Add your vehicle or bicycle details',
            description:
              'Keep motorized plate, insurance, and roadworthiness papers current. Bicycles are exempt from motorized filings.',
          },
          {
            title: 'Link a payout bank and accept jobs',
            description:
              'Connect a Nigerian bank account matching your name for wallet payouts, then bid on nearby Express and Smart Batch trips.',
          },
        ],
        noticeLead: 'Security notice:',
        noticeBody:
          'Do not share your password or email verification codes with anyone. Senddly staff will never ask for them by phone, WhatsApp, or email.',
        ctaLabel: 'Open Senddly',
      };

    case 'FLEET_OWNER':
      return {
        eyebrow: 'Account registered / Fleet partner',
        previewLabel: 'fleet partner account',
        accountType: 'Fleet',
        statusLabel: 'In review',
        lead: 'Your fleet partner account is registered. Our operations team reviews commercial fleet profiles before live dispatch access is enabled, keeping vehicles, drivers, and settlements protected.',
        steps: [
          {
            title: 'Confirm fleet onboarding details',
            description:
              'Ensure your business contact details and launch hub city are accurate so operations can review your profile smoothly.',
          },
          {
            title: 'Prepare motorized vehicle documentation',
            description:
              'Gather valid plate numbers, insurance, and roadworthiness records for each bike, mini van, or truck entering your fleet.',
          },
          {
            title: 'Coordinate approved rider assignments',
            description:
              'Once your fleet account is cleared, verified riders can be linked to vehicles with tracked compliance and payouts.',
          },
        ],
        noticeLead: 'Security notice:',
        noticeBody:
          'Do not share your password or email verification codes with anyone. Senddly staff will never ask for them by phone, WhatsApp, or email.',
        ctaLabel: 'Open Senddly',
      };

    case 'MERCHANT':
      return {
        eyebrow: 'Account activated / Merchant',
        previewLabel: 'merchant account',
        accountType: 'Merchant',
        statusLabel: 'Active',
        lead: 'Your merchant account is ready for daily dispatch. Book single Express runs or Shared Smart Batch routes, compare upfront Naira offers, and keep every drop-off documented.',
        steps: [
          {
            title: 'Complete business verification',
            description:
              'Finish identity verification inside Settings to unlock smooth refunds, billing records, and higher dispatch protection.',
          },
          {
            title: 'Schedule your first dispatch',
            description:
              'Pick a Bike, Mini Van, or Truck, add pickup gate notes, and accept the upfront offer that fits your delivery window.',
          },
          {
            title: 'Track confirmed handovers and receipts',
            description:
              'Every completed order closes with a recipient handover code and triggers an automated receipt straight to this inbox.',
          },
        ],
        noticeLead: 'Handover protection:',
        noticeBody:
          'Instruct your recipients to share the delivery confirmation code only after the package is physically received and checked.',
        ctaLabel: 'Open Senddly',
      };

    default:
      return {
        eyebrow: 'Account activated / Sender',
        previewLabel: 'sender account',
        accountType: 'Sender',
        statusLabel: 'Active',
        lead: 'Your account is live across web and mobile. Request a bike, mini van, or truck, compare upfront Naira offers from nearby riders, and follow every delivery to confirmed handover.',
        steps: [
          {
            title: 'Complete quick profile setup',
            description:
              'Keep your name and phone number current in Settings, and finish identity verification whenever you need full payout and refund access.',
          },
          {
            title: 'Request your first delivery',
            description:
              'Choose Direct Express or Shared Smart Batch, enter clear pickup and drop-off instructions, and compare live rider offers.',
          },
          {
            title: 'Confirm drop-off with peace of mind',
            description:
              'Funds stay protected until handover is confirmed, and a clean delivery receipt lands in this inbox as soon as the trip closes.',
          },
        ],
        noticeLead: 'Handover protection:',
        noticeBody:
          'Only share your delivery confirmation code with the rider once the recipient has physically received the package.',
        ctaLabel: 'Open Senddly',
      };
  }
}

export function WelcomeEmail({
  fullName,
  role,
  supportEmail,
  ctaUrl,
}: WelcomeEmailProps) {
  const rawFirst = firstNameOf(fullName).trim();
  const hasRealName = rawFirst.length > 0 && rawFirst.toLowerCase() !== 'there';
  const greeting = hasRealName
    ? `Welcome to Senddly, ${rawFirst}.`
    : 'Welcome to Senddly.';

  const normalizedRole = String(role || 'SENDER').toUpperCase();
  const config = getRoleConfig(normalizedRole);
  const resolvedCtaUrl = ctaUrl?.trim() || '';

  return (
    <Html lang="en">
      <Head />
      <Preview>
        {hasRealName
          ? `Welcome to Senddly, ${rawFirst}. Your ${config.previewLabel} is ready.`
          : `Welcome to Senddly. Your ${config.previewLabel} is ready.`}
      </Preview>
      <Body
        style={{
          margin: 0,
          padding: 0,
          backgroundColor: '#F8F9FA',
          fontFamily: SANS,
        }}
      >
        <Container
          style={{
            maxWidth: '540px',
            width: '100%',
            margin: '0 auto',
            padding: '32px 12px 28px 12px',
          }}
        >
          {/* Main flat card matching OTP verification shell */}
          <Section
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E5E7EB',
              borderRadius: '12px',
              overflow: 'hidden',
              borderCollapse: 'separate',
              borderSpacing: 0,
            }}
          >
            {/* Obsidian masthead with 3px emerald top rail */}
            <Section
              style={{
                backgroundColor: '#0B0F19',
                borderTop: '3px solid #10B981',
                padding: '18px 28px',
              }}
            >
              <Row>
                <Column style={{ width: '50%', verticalAlign: 'middle' }}>
                  <Text
                    style={{
                      margin: 0,
                      fontFamily: SANS,
                      fontSize: '18px',
                      fontWeight: 700,
                      letterSpacing: '-0.025em',
                      color: '#FFFFFF',
                      lineHeight: '22px',
                    }}
                  >
                    Senddly
                  </Text>
                </Column>
                <Column
                  style={{
                    width: '50%',
                    verticalAlign: 'middle',
                    textAlign: 'right',
                  }}
                >
                  <Text
                    style={{
                      margin: 0,
                      fontFamily: MONO,
                      fontSize: '10px',
                      fontWeight: 600,
                      letterSpacing: '0.12em',
                      textTransform: 'uppercase',
                      color: '#94A3B8',
                      lineHeight: '16px',
                    }}
                  >
                    LOS / ABV / PHC
                  </Text>
                </Column>
              </Row>
            </Section>

            {/* Body */}
            <Section style={{ padding: '32px 28px 28px 28px' }}>
              <Text
                style={{
                  margin: '0 0 10px 0',
                  fontFamily: MONO,
                  fontSize: '10px',
                  fontWeight: 600,
                  letterSpacing: '0.14em',
                  textTransform: 'uppercase',
                  color: '#047857',
                  lineHeight: '14px',
                }}
              >
                {config.eyebrow}
              </Text>

              <Heading
                as="h1"
                style={{
                  margin: '0 0 12px 0',
                  fontFamily: SANS,
                  fontSize: '25px',
                  fontWeight: 700,
                  letterSpacing: '-0.03em',
                  color: '#0B0F19',
                  lineHeight: '31px',
                }}
              >
                {greeting}
              </Heading>

              <Text
                style={{
                  margin: '0 0 24px 0',
                  fontFamily: SANS,
                  fontSize: '14px',
                  color: '#4B5563',
                  lineHeight: '22px',
                }}
              >
                {config.lead}
              </Text>

              {/* Hairline 3-column account summary strip */}
              <Section
                style={{
                  backgroundColor: '#F8F9FA',
                  border: '1px solid #E5E7EB',
                  borderRadius: '8px',
                  margin: '0 0 26px 0',
                  borderCollapse: 'separate',
                  borderSpacing: 0,
                }}
              >
                <Row>
                  <Column
                    style={{
                      width: '34%',
                      padding: '12px 12px',
                      borderRight: '1px solid #E5E7EB',
                      verticalAlign: 'top',
                    }}
                  >
                    <Text
                      style={{
                        margin: '0 0 3px 0',
                        fontFamily: MONO,
                        fontSize: '9px',
                        fontWeight: 600,
                        letterSpacing: '0.12em',
                        textTransform: 'uppercase',
                        color: '#64748B',
                        lineHeight: '12px',
                      }}
                    >
                      Type
                    </Text>
                    <Text
                      style={{
                        margin: 0,
                        fontFamily: SANS,
                        fontSize: '12.5px',
                        fontWeight: 600,
                        color: '#0B0F19',
                        lineHeight: '17px',
                      }}
                    >
                      {config.accountType}
                    </Text>
                  </Column>
                  <Column
                    style={{
                      width: '36%',
                      padding: '12px 12px',
                      borderRight: '1px solid #E5E7EB',
                      verticalAlign: 'top',
                    }}
                  >
                    <Text
                      style={{
                        margin: '0 0 3px 0',
                        fontFamily: MONO,
                        fontSize: '9px',
                        fontWeight: 600,
                        letterSpacing: '0.12em',
                        textTransform: 'uppercase',
                        color: '#64748B',
                        lineHeight: '12px',
                      }}
                    >
                      Access
                    </Text>
                    <Text
                      style={{
                        margin: 0,
                        fontFamily: SANS,
                        fontSize: '12.5px',
                        fontWeight: 600,
                        color: '#0B0F19',
                        lineHeight: '17px',
                      }}
                    >
                      Web &amp; Mobile
                    </Text>
                  </Column>
                  <Column
                    style={{
                      width: '30%',
                      padding: '12px 12px',
                      verticalAlign: 'top',
                    }}
                  >
                    <Text
                      style={{
                        margin: '0 0 3px 0',
                        fontFamily: MONO,
                        fontSize: '9px',
                        fontWeight: 600,
                        letterSpacing: '0.12em',
                        textTransform: 'uppercase',
                        color: '#64748B',
                        lineHeight: '12px',
                      }}
                    >
                      Status
                    </Text>
                    <Text
                      style={{
                        margin: 0,
                        fontFamily: SANS,
                        fontSize: '12.5px',
                        fontWeight: 600,
                        color: '#047857',
                        lineHeight: '17px',
                      }}
                    >
                      {config.statusLabel}
                    </Text>
                  </Column>
                </Row>
              </Section>

              {/* Next steps header */}
              <Text
                style={{
                  margin: '0 0 10px 0',
                  fontFamily: MONO,
                  fontSize: '10px',
                  fontWeight: 600,
                  letterSpacing: '0.12em',
                  textTransform: 'uppercase',
                  color: '#64748B',
                  lineHeight: '14px',
                }}
              >
                Getting started
              </Text>

              {/* Crisp numbered rows with hairline rules */}
              <Section
                style={{
                  border: '1px solid #E5E7EB',
                  borderRadius: '8px',
                  padding: '0 18px',
                  margin: '0 0 24px 0',
                  borderCollapse: 'separate',
                  borderSpacing: 0,
                }}
              >
                {config.steps.map((step, i) => {
                  const isLast = i === config.steps.length - 1;
                  return (
                    <Row key={step.title}>
                      <Column
                        style={{
                          width: '30px',
                          verticalAlign: 'top',
                          paddingTop: '15px',
                          paddingBottom: '15px',
                          borderBottom: isLast ? 'none' : '1px solid #ECEEF2',
                        }}
                      >
                        <Text
                          style={{
                            margin: 0,
                            fontFamily: MONO,
                            fontSize: '11px',
                            fontWeight: 700,
                            color: '#059669',
                            lineHeight: '19px',
                          }}
                        >
                          {`0${i + 1}`}
                        </Text>
                      </Column>
                      <Column
                        style={{
                          verticalAlign: 'top',
                          paddingTop: '14px',
                          paddingBottom: '14px',
                          borderBottom: isLast ? 'none' : '1px solid #ECEEF2',
                        }}
                      >
                        <Text
                          style={{
                            margin: '0 0 3px 0',
                            fontFamily: SANS,
                            fontSize: '13.5px',
                            fontWeight: 600,
                            color: '#0B0F19',
                            lineHeight: '19px',
                          }}
                        >
                          {step.title}
                        </Text>
                        <Text
                          style={{
                            margin: 0,
                            fontFamily: SANS,
                            fontSize: '12.5px',
                            color: '#4B5563',
                            lineHeight: '19px',
                          }}
                        >
                          {step.description}
                        </Text>
                      </Column>
                    </Row>
                  );
                })}
              </Section>

              {/* Optional flat obsidian CTA (rendered only when ctaUrl is provided) */}
              {resolvedCtaUrl ? (
                <Section style={{ margin: '0 0 24px 0' }}>
                  <Link
                    href={resolvedCtaUrl}
                    style={{
                      display: 'inline-block',
                      backgroundColor: '#0B0F19',
                      color: '#FFFFFF',
                      fontFamily: SANS,
                      fontSize: '13px',
                      fontWeight: 600,
                      textDecoration: 'none',
                      padding: '12px 22px',
                      borderRadius: '8px',
                      lineHeight: '16px',
                    }}
                  >
                    {config.ctaLabel}
                  </Link>
                </Section>
              ) : null}

              {/* Flat emerald security / handover notice */}
              <Section
                style={{
                  backgroundColor: '#ECFDF5',
                  border: '1px solid #D1FAE5',
                  borderRadius: '8px',
                  padding: '14px 16px',
                }}
              >
                <Text
                  style={{
                    margin: 0,
                    fontFamily: SANS,
                    fontSize: '12px',
                    color: '#064E3B',
                    lineHeight: '19px',
                  }}
                >
                  <strong style={{ fontWeight: 600, color: '#047857' }}>
                    {config.noticeLead}{' '}
                  </strong>
                  {config.noticeBody}
                </Text>
              </Section>

              <Hr
                style={{
                  border: 'none',
                  borderTop: '1px solid #ECEEF2',
                  margin: '24px 0 18px 0',
                }}
              />

              <Text
                style={{
                  margin: 0,
                  fontFamily: SANS,
                  fontSize: '12px',
                  color: '#64748B',
                  lineHeight: '19px',
                }}
              >
                Your single Senddly account works across the web portal, Android,
                and iOS apps.
              </Text>
            </Section>
          </Section>

          {/* Outer canvas footer */}
          <Section style={{ padding: '20px 16px 0 16px', textAlign: 'center' }}>
            <Text
              style={{
                margin: 0,
                fontFamily: SANS,
                fontSize: '11px',
                color: '#64748B',
                lineHeight: '18px',
              }}
            >
              Senddly &middot; Lagos, Abuja &amp; Port Harcourt
              <br />
              Need help? Contact{' '}
              <Link
                href={`mailto:${supportEmail}`}
                style={{ color: '#0B0F19', textDecoration: 'underline' }}
              >
                {supportEmail}
              </Link>
              <br />
              &copy; 2026 Senddly. All rights reserved.
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}
