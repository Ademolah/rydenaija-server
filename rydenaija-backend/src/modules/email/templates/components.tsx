import { Column, Row, Section, Text } from '@react-email/components';
import type { CSSProperties, ReactNode } from 'react';
import { theme } from './theme.js';

export function StatusPill({
  label,
  tone = 'success',
}: {
  label: string;
  tone?: 'success' | 'neutral';
}) {
  const isSuccess = tone === 'success';
  const pillStyle: CSSProperties = {
    display: 'inline-block',
    padding: '5px 11px',
    borderRadius: '999px',
    fontSize: '11px',
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    lineHeight: '14px',
    backgroundColor: isSuccess ? theme.successBg : theme.neutralBadgeBg,
    border: `1px solid ${isSuccess ? theme.successBorder : theme.neutralBadgeBorder}`,
    color: isSuccess ? theme.successText : theme.neutralBadgeText,
  };

  return <span style={pillStyle}>{label}</span>;
}

export function HeroAmount({
  label,
  amount,
}: {
  label: string;
  amount: string;
}) {
  return (
    <Section
      style={{
        backgroundColor: theme.bgSubtle,
        border: `1px solid ${theme.border}`,
        borderRadius: '12px',
        padding: '20px 22px',
        marginTop: '20px',
        marginBottom: '20px',
      }}
    >
      <Text
        style={{
          margin: '0 0 6px 0',
          fontSize: '11px',
          fontWeight: 600,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: theme.textMuted,
        }}
      >
        {label}
      </Text>
      <Text
        style={{
          margin: 0,
          fontSize: '30px',
          lineHeight: '36px',
          fontWeight: 700,
          letterSpacing: '-0.025em',
          color: theme.obsidian,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {amount}
      </Text>
    </Section>
  );
}

export function DetailCard({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <Section
      style={{
        border: `1px solid ${theme.border}`,
        borderRadius: '12px',
        padding: '6px 18px',
        marginTop: '16px',
        marginBottom: '16px',
      }}
    >
      {title ? (
        <Text
          style={{
            margin: '10px 0 4px 0',
            fontSize: '11px',
            fontWeight: 600,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: theme.textMuted,
          }}
        >
          {title}
        </Text>
      ) : null}
      {children}
    </Section>
  );
}

export function DetailRow({
  label,
  value,
  mono = false,
  isLast = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  isLast?: boolean;
}) {
  return (
    <Row
      style={{
        borderBottom: isLast ? 'none' : `1px solid ${theme.divider}`,
      }}
    >
      <Column
        style={{
          padding: '12px 12px 12px 0',
          width: '40%',
          verticalAlign: 'top',
          fontSize: '13px',
          lineHeight: '18px',
          color: theme.textMuted,
        }}
      >
        {label}
      </Column>
      <Column
        align="right"
        style={{
          padding: '12px 0',
          width: '60%',
          verticalAlign: 'top',
          fontSize: mono ? '12.5px' : '13px',
          lineHeight: '18px',
          fontWeight: 600,
          color: theme.textPrimary,
          fontVariantNumeric: 'tabular-nums',
          fontFamily: mono
            ? "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace"
            : theme.fontFamily,
          wordBreak: 'break-word',
        }}
      >
        {value}
      </Column>
    </Row>
  );
}

export function RouteSummary({
  pickupAddress,
  dropoffAddress,
}: {
  pickupAddress: string;
  dropoffAddress: string;
}) {
  return (
    <Section
      style={{
        border: `1px solid ${theme.border}`,
        borderRadius: '12px',
        padding: '16px 18px',
        marginTop: '16px',
        marginBottom: '16px',
      }}
    >
      <Row>
        <Column style={{ width: '20px', verticalAlign: 'top', paddingTop: '5px' }}>
          <div
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '999px',
              backgroundColor: theme.obsidian,
            }}
          />
        </Column>
        <Column style={{ verticalAlign: 'top', paddingBottom: '14px' }}>
          <Text
            style={{
              margin: '0 0 2px 0',
              fontSize: '11px',
              fontWeight: 600,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: theme.textMuted,
            }}
          >
            Pickup
          </Text>
          <Text
            style={{
              margin: 0,
              fontSize: '13.5px',
              lineHeight: '19px',
              fontWeight: 500,
              color: theme.textPrimary,
            }}
          >
            {pickupAddress}
          </Text>
        </Column>
      </Row>
      <Row style={{ borderTop: `1px solid ${theme.divider}` }}>
        <Column style={{ width: '20px', verticalAlign: 'top', paddingTop: '18px' }}>
          <div
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '999px',
              backgroundColor: theme.successText,
            }}
          />
        </Column>
        <Column style={{ verticalAlign: 'top', paddingTop: '14px' }}>
          <Text
            style={{
              margin: '0 0 2px 0',
              fontSize: '11px',
              fontWeight: 600,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: theme.textMuted,
            }}
          >
            Drop-off
          </Text>
          <Text
            style={{
              margin: 0,
              fontSize: '13.5px',
              lineHeight: '19px',
              fontWeight: 500,
              color: theme.textPrimary,
            }}
          >
            {dropoffAddress}
          </Text>
        </Column>
      </Row>
    </Section>
  );
}

export function NumberedStep({
  index,
  title,
  description,
  isLast = false,
}: {
  index: string;
  title: string;
  description: string;
  isLast?: boolean;
}) {
  return (
    <Row style={{ borderBottom: isLast ? 'none' : `1px solid ${theme.divider}` }}>
      <Column style={{ width: '38px', verticalAlign: 'top', padding: '14px 10px 14px 0' }}>
        <div
          style={{
            width: '26px',
            height: '26px',
            borderRadius: '8px',
            backgroundColor: theme.obsidian,
            color: '#FFFFFF',
            fontSize: '12px',
            fontWeight: 700,
            lineHeight: '26px',
            textAlign: 'center',
          }}
        >
          {index}
        </div>
      </Column>
      <Column style={{ verticalAlign: 'top', padding: '13px 0' }}>
        <Text
          style={{
            margin: '0 0 2px 0',
            fontSize: '14px',
            fontWeight: 600,
            lineHeight: '19px',
            color: theme.textPrimary,
          }}
        >
          {title}
        </Text>
        <Text
          style={{
            margin: 0,
            fontSize: '13px',
            lineHeight: '19px',
            color: theme.textMuted,
          }}
        >
          {description}
        </Text>
      </Column>
    </Row>
  );
}
