import {
  Body,
  Column,
  Container,
  Head,
  Hr,
  Html,
  Link,
  Preview,
  Row,
  Section,
  Text,
} from '@react-email/components';
import type { ReactNode } from 'react';
import { theme } from './theme.js';

interface EmailLayoutProps {
  previewText: string;
  supportEmail: string;
  footerNote?: string;
  children: ReactNode;
}

export function EmailLayout({
  previewText,
  supportEmail,
  footerNote,
  children,
}: EmailLayoutProps) {
  const year = new Date().getFullYear();

  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light" />
        <meta name="supported-color-schemes" content="light" />
      </Head>
      <Preview>{previewText}</Preview>
      <Body
        style={{
          margin: 0,
          padding: '32px 16px',
          backgroundColor: theme.bgCanvas,
          fontFamily: theme.fontFamily,
          color: theme.textPrimary,
          WebkitFontSmoothing: 'antialiased',
        }}
      >
        <Container
          style={{
            maxWidth: '560px',
            margin: '0 auto',
          }}
        >
          <Section style={{ padding: '0 4px 18px 4px' }}>
            <Row>
              <Column style={{ width: '36px', verticalAlign: 'middle' }}>
                <div
                  style={{
                    width: '30px',
                    height: '30px',
                    borderRadius: '8px',
                    backgroundColor: theme.obsidian,
                    color: '#FFFFFF',
                    fontSize: '15px',
                    fontWeight: 700,
                    lineHeight: '30px',
                    textAlign: 'center',
                    letterSpacing: '-0.02em',
                  }}
                >
                  S
                </div>
              </Column>
              <Column style={{ verticalAlign: 'middle' }}>
                <Text
                  style={{
                    margin: 0,
                    fontSize: '18px',
                    fontWeight: 700,
                    letterSpacing: '-0.03em',
                    color: theme.obsidian,
                  }}
                >
                  Senddly
                </Text>
              </Column>
              <Column align="right" style={{ verticalAlign: 'middle' }}>
                <Text
                  style={{
                    margin: 0,
                    fontSize: '11px',
                    fontWeight: 600,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    color: theme.textMuted,
                  }}
                >
                  Automated Notice
                </Text>
              </Column>
            </Row>
          </Section>

          <Section
            style={{
              backgroundColor: theme.bgCard,
              border: `1px solid ${theme.border}`,
              borderRadius: '16px',
              padding: '32px 28px',
            }}
          >
            {children}

            <Hr
              style={{
                borderColor: theme.divider,
                borderTopWidth: '1px',
                borderTopStyle: 'solid',
                borderBottomWidth: 0,
                borderLeftWidth: 0,
                borderRightWidth: 0,
                marginTop: '28px',
                marginBottom: '20px',
              }}
            />

            <Text
              style={{
                margin: '0 0 6px 0',
                fontSize: '12.5px',
                lineHeight: '19px',
                color: theme.textMuted,
              }}
            >
              {footerNote ??
                'This is a transactional notification for your Senddly account. We only email you for account setup, completed deliveries, and successful payouts.'}
            </Text>
            <Text
              style={{
                margin: 0,
                fontSize: '12.5px',
                lineHeight: '19px',
                color: theme.textMuted,
              }}
            >
              Questions? Reach us at{' '}
              <Link
                href={`mailto:${supportEmail}`}
                style={{
                  color: theme.obsidian,
                  fontWeight: 600,
                  textDecoration: 'none',
                }}
              >
                {supportEmail}
              </Link>
              .
            </Text>
          </Section>

          <Section style={{ padding: '18px 8px 0 8px', textAlign: 'center' }}>
            <Text
              style={{
                margin: 0,
                fontSize: '11.5px',
                lineHeight: '17px',
                color: theme.textMuted,
              }}
            >
              © {year} Senddly. Reliable dispatch across Nigeria.
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}
