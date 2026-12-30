/**
 * Pure, Cloudflare Workers-safe deterministic PII scrubber.
 *
 * Runs BEFORE any playbook, objection guide, or call transcript leaves our
 * boundary for scenario compilation so raw customer identifiers never reach an
 * external model provider.
 */

export interface PiiRedactionCounts {
  email: number;
  ssn: number;
  card: number;
  phone: number;
  address: number;
}

export interface PiiRedactionResult {
  redactedText: string;
  totalRedacted: number;
  counts: PiiRedactionCounts;
}

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const CARD_RE = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g;
const PHONE_RE =
  /(?:\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?(?:\d[\s.-]?){6,14}\d|(?:(?:\b1[\s.-]?)?(?:\(\d{3}\)[\s.-]?|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b))/g;
const ADDRESS_RE =
  /\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Way|Parkway|Pkwy|Circle|Cir|Place|Pl|Terrace|Ter|Trail|Trl|Highway|Hwy|Square|Sq)\.?(?:\s+(?:N|S|E|W|NE|NW|SE|SW))?(?:\s*,?\s*(?:Apt|Apartment|Suite|Ste|Unit|#)\s*[A-Za-z0-9-]+)?\b/gi;

function replaceAndCount(
  text: string,
  pattern: RegExp,
  placeholder: string
): { text: string; count: number } {
  let count = 0;
  const next = text.replace(pattern, () => {
    count += 1;
    return placeholder;
  });
  return { text: next, count };
}

export function redactPii(input: string): PiiRedactionResult {
  const counts: PiiRedactionCounts = {
    email: 0,
    ssn: 0,
    card: 0,
    phone: 0,
    address: 0,
  };

  let current = input;

  // Order matters: emails and SSNs first, then 13-19 digit cards before phones,
  // then phones, then street addresses so overlapping digit patterns never collide.
  const emailPass = replaceAndCount(current, EMAIL_RE, '[REDACTED_EMAIL]');
  current = emailPass.text;
  counts.email = emailPass.count;

  const ssnPass = replaceAndCount(current, SSN_RE, '[REDACTED_SSN]');
  current = ssnPass.text;
  counts.ssn = ssnPass.count;

  const cardPass = replaceAndCount(current, CARD_RE, '[REDACTED_CARD]');
  current = cardPass.text;
  counts.card = cardPass.count;

  const phonePass = replaceAndCount(current, PHONE_RE, '[REDACTED_PHONE]');
  current = phonePass.text;
  counts.phone = phonePass.count;

  const addressPass = replaceAndCount(current, ADDRESS_RE, '[REDACTED_ADDRESS]');
  current = addressPass.text;
  counts.address = addressPass.count;

  const totalRedacted =
    counts.email + counts.ssn + counts.card + counts.phone + counts.address;

  return {
    redactedText: current,
    totalRedacted,
    counts,
  };
}
