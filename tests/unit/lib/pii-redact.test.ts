import { describe, it, expect } from 'vitest';
import { redactPii } from '@/lib/pii-redact';

describe('redactPii', () => {
  it('redacts emails, SSNs, payment cards, phone numbers, and street addresses with accurate counts', () => {
    const input = [
      'Customer Jane Doe called from +1 (415) 555-0192 or 555-234-5678.',
      'Her email is jane.doe@example.com and backup is billing+vip@acme.co.uk.',
      'She verified SSN 123-45-6789 and card 4111-2222-3333-4444.',
      'Shipping address: 742 Evergreen Terrace and billing at 123 Main St, Suite 4B.',
    ].join('\n');

    const result = redactPii(input);

    expect(result.redactedText).not.toContain('jane.doe@example.com');
    expect(result.redactedText).not.toContain('billing+vip@acme.co.uk');
    expect(result.redactedText).not.toContain('123-45-6789');
    expect(result.redactedText).not.toContain('4111-2222-3333-4444');
    expect(result.redactedText).not.toContain('415');
    expect(result.redactedText).not.toContain('555-234-5678');
    expect(result.redactedText).not.toContain('742 Evergreen Terrace');
    expect(result.redactedText).not.toContain('123 Main St');

    expect(result.redactedText).toContain('[REDACTED_EMAIL]');
    expect(result.redactedText).toContain('[REDACTED_SSN]');
    expect(result.redactedText).toContain('[REDACTED_CARD]');
    expect(result.redactedText).toContain('[REDACTED_PHONE]');
    expect(result.redactedText).toContain('[REDACTED_ADDRESS]');

    expect(result.counts).toEqual({
      email: 2,
      ssn: 1,
      card: 1,
      phone: 2,
      address: 2,
    });
    expect(result.totalRedacted).toBe(8);
  });

  it('handles 13-19 digit cards with spaces and international phone numbers', () => {
    const input = 'Card 3782 822463 10005 and UK line +44 20 7946 0958 at 450 Oak Ave.';
    const result = redactPii(input);

    expect(result.redactedText).toContain('[REDACTED_CARD]');
    expect(result.redactedText).toContain('[REDACTED_PHONE]');
    expect(result.redactedText).toContain('[REDACTED_ADDRESS]');
    expect(result.counts.card).toBe(1);
    expect(result.counts.phone).toBe(1);
    expect(result.counts.address).toBe(1);
    expect(result.totalRedacted).toBe(3);
  });

  it('returns zero counts and leaves clean text untouched', () => {
    const input = 'Customer wants a refund because the annual plan renewed 2 days ago.';
    const result = redactPii(input);

    expect(result.redactedText).toBe(input);
    expect(result.totalRedacted).toBe(0);
    expect(result.counts).toEqual({
      email: 0,
      ssn: 0,
      card: 0,
      phone: 0,
      address: 0,
    });
  });
});
