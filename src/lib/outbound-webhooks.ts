/**
 * SSRF-safe outbound webhook utilities — URL validation, secret generation and
 * masking, and HMAC-SHA256 payload signing.
 *
 * Pure Web Crypto only (Cloudflare Workers / OpenNext safe — no Node built-ins,
 * no `Buffer`, no `process.env`).
 */

export const ALLOWED_WEBHOOK_EVENTS = [
  'session.scored',
  'audition.completed',
  'certificate.earned',
] as const;

export type WebhookEvent = (typeof ALLOWED_WEBHOOK_EVENTS)[number];

export type WebhookUrlValidationResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isBlockedIpv4(host: string): boolean {
  const match = IPV4_RE.exec(host);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;

  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT & cloud metadata (e.g. 100.100.100.200)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF protocol / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

/**
 * Returns true if a DNS-resolved IPv6 address is non-public / private / special-use
 * (loopback, unspecified, ULA fc00::/7, link-local fe80::/10, multicast ff00::/8,
 * IPv4-mapped ::ffff:/96, deprecated IPv4-compatible ::/96, NAT64 64:ff9b::/96,
 * 6to4 2002::/16, Teredo 2001:0::/32, documentation 2001:db8::/32).
 */
export function isBlockedResolvedIpv6(ip: string): boolean {
  const lower = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower.includes(':')) return true;
  if (lower.startsWith('::')) return true; // ::, ::1, ::ffff:*, deprecated ::/96
  if (lower.startsWith('0:') || lower.startsWith('0000:')) return true;
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('ff')) return true;
  if (
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb')
  ) {
    return true;
  }
  if (
    lower.startsWith('64:ff9b:') ||
    lower.startsWith('2002:') ||
    lower.startsWith('2001:db8:') ||
    lower.startsWith('2001:0db8:') ||
    lower.startsWith('2001:0:') ||
    lower.startsWith('2001:0000:') ||
    lower.startsWith('100::')
  ) {
    return true;
  }
  return false;
}

function isRawIpv6Literal(host: string): boolean {
  const unwrapped =
    host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  // Block all raw IPv6 literals (including loopback, ULA, link-local,
  // IPv4-mapped ::ffff:/96, deprecated IPv4-compatible ::/96 such as
  // [::192.168.1.1] -> [::c0a8:101], NAT64 64:ff9b::/96, 6to4, and Teredo).
  // Legitimate HTTPS webhook destinations use DNS hostnames with TLS certs.
  return unwrapped.includes(':');
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  if (!normalized) return true;
  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal')
  ) {
    return true;
  }
  // Reject pure integer/hex IPv4 obfuscation (e.g. 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(normalized)) return true;
  if (isRawIpv6Literal(normalized)) return true;
  if (isBlockedIpv4(normalized)) return true;
  return false;
}

/**
 * Validate an operator-supplied outbound webhook destination against SSRF at
 * registration time. Requires HTTPS, forbids embedded credentials, and blocks
 * localhost, internal TLDs, raw IPv6 literals, and all non-public IPv4 ranges.
 *
 * NOTE: Any future delivery worker MUST ALSO enforce `redirect: 'error'` and
 * egress/DNS IP validation at send time to prevent DNS rebinding and redirect SSRF.
 */
export function validateWebhookUrl(rawUrl: unknown): WebhookUrlValidationResult {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return { ok: false, error: 'Webhook URL is required' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Invalid webhook URL' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Webhook URL must use HTTPS' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Webhook URL must not contain credentials' };
  }

  if (isBlockedHostname(parsed.hostname)) {
    return { ok: false, error: 'Webhook URL host is not allowed' };
  }

  return { ok: true, url: parsed.toString() };
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Generate a high-entropy outbound signing secret (`whsec_xpe_` + 48 hex chars).
 */
export function generateWebhookSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `whsec_xpe_${bytesToHex(bytes)}`;
}

/**
 * Mask a signing secret for list/read responses so the raw secret is never
 * leaked after creation.
 */
export function maskWebhookSecret(secret: string): string {
  const prefix = secret.slice(0, 14);
  const suffix = secret.slice(-4);
  return `${prefix}…${suffix}`;
}

/**
 * Compute an HMAC-SHA256 signature header over `${t}.${rawBody}` using Web
 * Crypto, returning `t=<unixSec>,v1=<hex>`.
 */
export async function signOutboundWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSec?: number,
): Promise<string> {
  const t = timestampSec ?? Math.floor(Date.now() / 1000);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${t}.${rawBody}`),
  );
  const hex = bytesToHex(new Uint8Array(signature));
  return `t=${t},v1=${hex}`;
}
