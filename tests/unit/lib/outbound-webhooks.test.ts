import { describe, it, expect } from 'vitest';
import {
  ALLOWED_WEBHOOK_EVENTS,
  validateWebhookUrl,
  generateWebhookSecret,
  maskWebhookSecret,
  signOutboundWebhookPayload,
} from '@/lib/outbound-webhooks';

describe('outbound-webhooks — SSRF URL validation', () => {
  it('exposes the three allowed outbound webhook events', () => {
    expect(ALLOWED_WEBHOOK_EVENTS).toEqual([
      'session.scored',
      'audition.completed',
      'certificate.earned',
    ]);
  });

  it('accepts valid public HTTPS webhook URLs', () => {
    const res = validateWebhookUrl('https://hooks.example.com/xpelevator/events');
    expect(res).toEqual({
      ok: true,
      url: 'https://hooks.example.com/xpelevator/events',
    });
  });

  it('rejects non-HTTPS schemes and malformed URLs', () => {
    expect(validateWebhookUrl('http://hooks.example.com/events').ok).toBe(false);
    expect(validateWebhookUrl('ftp://hooks.example.com/events').ok).toBe(false);
    expect(validateWebhookUrl('not-a-url').ok).toBe(false);
    expect(validateWebhookUrl('').ok).toBe(false);
    expect(validateWebhookUrl(null).ok).toBe(false);
  });

  it('rejects URLs containing embedded credentials', () => {
    expect(validateWebhookUrl('https://user:pass@hooks.example.com/events').ok).toBe(false);
    expect(validateWebhookUrl('https://token@hooks.example.com/events').ok).toBe(false);
  });

  it('blocks localhost, .localhost, .local, and .internal hosts', () => {
    expect(validateWebhookUrl('https://localhost/webhook').ok).toBe(false);
    expect(validateWebhookUrl('https://api.localhost/webhook').ok).toBe(false);
    expect(validateWebhookUrl('https://printer.local/webhook').ok).toBe(false);
    expect(validateWebhookUrl('https://metadata.google.internal/computeMetadata/v1/').ok).toBe(false);
  });

  it('blocks IPv4 loopback, private, link-local, and unspecified ranges', () => {
    const blocked = [
      'https://127.0.0.1/hook',
      'https://127.255.0.1/hook',
      'https://10.0.0.1/hook',
      'https://0.0.0.0/hook',
      'https://169.254.169.254/latest/meta-data/',
      'https://192.168.1.10/hook',
      'https://172.16.0.1/hook',
      'https://172.31.255.254/hook',
    ];
    for (const url of blocked) {
      expect(validateWebhookUrl(url).ok, `expected ${url} to be blocked`).toBe(false);
    }
    // 172.15.x and 172.32.x are public IPv4 ranges
    expect(validateWebhookUrl('https://172.15.0.1/hook').ok).toBe(true);
    expect(validateWebhookUrl('https://172.32.0.1/hook').ok).toBe(true);
  });

  it('blocks raw IPv6 literals (loopback, ULA, link-local, IPv4-mapped, IPv4-compatible, NAT64) and CGNAT/obfuscated IPv4', () => {
    const blocked = [
      'https://[::1]/hook',
      'https://[fc00::1]/hook',
      'https://[fd12:3456::1]/hook',
      'https://[fe80::1]/hook',
      'https://[::ffff:127.0.0.1]/hook',
      'https://[::ffff:169.254.169.254]/hook',
      'https://[::192.168.1.1]/hook',
      'https://[::172.16.0.1]/hook',
      'https://[::169.254.169.254]/hook',
      'https://[64:ff9b::192.168.1.1]/hook',
      'https://[2002:c0a8:0101::1]/hook',
      'https://100.64.0.1/hook',
      'https://100.100.100.200/hook',
      'https://2130706433/hook',
      'https://0x7f000001/hook',
    ];
    for (const url of blocked) {
      expect(validateWebhookUrl(url).ok, `expected ${url} to be blocked`).toBe(false);
    }
  });
});

describe('outbound-webhooks — secrets and HMAC signing', () => {
  it('generates whsec_xpe_ secrets with 48 random hex characters', () => {
    const a = generateWebhookSecret();
    const b = generateWebhookSecret();
    expect(a).toMatch(/^whsec_xpe_[0-9a-f]{48}$/);
    expect(b).toMatch(/^whsec_xpe_[0-9a-f]{48}$/);
    expect(a).not.toBe(b);
  });

  it('masks secrets to first 14 chars + ellipsis + last 4 chars without leaking the full value', () => {
    const secret = 'whsec_xpe_0123456789abcdef0123456789abcdef0123456789abcdef';
    const masked = maskWebhookSecret(secret);
    expect(masked).toBe('whsec_xpe_0123…cdef');
    expect(masked).not.toBe(secret);
    expect(masked.length).toBeLessThan(secret.length);
  });

  it('signs payloads deterministically with HMAC-SHA256 in t=<sec>,v1=<hex> format', async () => {
    const secret = 'whsec_xpe_testsecret1234567890';
    const body = JSON.stringify({ event: 'session.scored', score: 92 });
    const sig1 = await signOutboundWebhookPayload(body, secret, 1700000000);
    const sig2 = await signOutboundWebhookPayload(body, secret, 1700000000);
    const sigDifferentBody = await signOutboundWebhookPayload(body + ' ', secret, 1700000000);
    const sigDifferentTime = await signOutboundWebhookPayload(body, secret, 1700000001);

    expect(sig1).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    expect(sig1).toBe(sig2);
    expect(sig1).not.toBe(sigDifferentBody);
    expect(sig1).not.toBe(sigDifferentTime);
  });
});
