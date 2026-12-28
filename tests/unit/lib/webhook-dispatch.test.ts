import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { sqlMock, logMock } = vi.hoisted(() => ({
  sqlMock: vi.fn(),
  logMock: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  sql: sqlMock,
}));

vi.mock('@/lib/log', () => ({
  log: logMock,
  errorFields: (err: unknown) => ({
    error: err instanceof Error ? err.message : String(err),
  }),
}));

import { dispatchOrgWebhookEvent } from '@/lib/webhook-dispatch';
import { signOutboundWebhookPayload } from '@/lib/outbound-webhooks';

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  sqlMock.mockReset();
  logMock.mockReset();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('dispatchOrgWebhookEvent', () => {
  it('filters subscribed endpoints, signs payload, sets redirect: error + timeout, and delivers', async () => {
    sqlMock.mockResolvedValueOnce([
      {
        id: 'ep-match',
        url: 'https://hooks.example.com/xpe/events',
        secret: 'whsec_xpe_test_secret_123',
        events: ['certificate.earned', 'audition.completed'],
      },
      {
        id: 'ep-other-event',
        url: 'https://hooks.example.com/xpe/other',
        secret: 'whsec_xpe_other_secret',
        events: ['session.scored'],
      },
    ]);

    fetchMock.mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const result = await dispatchOrgWebhookEvent('org-1', 'certificate.earned', {
      certCode: 'XPE-ABCD-1234',
      avgScore: 8.9,
    });

    expect(result).toEqual({ attempted: 1, delivered: 1, failed: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://hooks.example.com/xpe/events');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);

    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-XPE-Event']).toBe('certificate.earned');
    expect(headers['X-XPE-Signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);

    const rawBody = String(init.body);
    const parsed = JSON.parse(rawBody) as {
      id: string;
      event: string;
      timestamp: string;
      orgId: string;
      data: Record<string, unknown>;
    };
    expect(typeof parsed.id).toBe('string');
    expect(parsed.event).toBe('certificate.earned');
    expect(parsed.orgId).toBe('org-1');
    expect(parsed.data).toEqual({ certCode: 'XPE-ABCD-1234', avgScore: 8.9 });

    // Verify HMAC signature matches the exact timestamp and raw body
    const tMatch = /^t=(\d+),v1=/.exec(headers['X-XPE-Signature']);
    expect(tMatch).not.toBeNull();
    const expectedSig = await signOutboundWebhookPayload(
      rawBody,
      'whsec_xpe_test_secret_123',
      Number(tMatch![1]),
    );
    expect(headers['X-XPE-Signature']).toBe(expectedSig);
  });

  it('re-validates URLs before delivery and skips invalid/SSRF URLs with a warn log', async () => {
    sqlMock.mockResolvedValueOnce([
      {
        id: 'ep-ssrf',
        url: 'https://127.0.0.1/internal',
        secret: 'whsec_xpe_secret_1',
        events: ['audition.completed'],
      },
      {
        id: 'ep-http',
        url: 'http://hooks.example.com/insecure',
        secret: 'whsec_xpe_secret_2',
        events: ['audition.completed'],
      },
    ]);

    const result = await dispatchOrgWebhookEvent('org-1', 'audition.completed', {
      submissionId: 'sub-1',
    });

    expect(result).toEqual({ attempted: 0, delivered: 0, failed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logMock).toHaveBeenCalledWith(
      'warn',
      'webhook.invalid_url_skipped',
      expect.objectContaining({ orgId: 'org-1', endpointId: 'ep-ssrf' }),
    );
    expect(logMock).toHaveBeenCalledWith(
      'warn',
      'webhook.invalid_url_skipped',
      expect.objectContaining({ orgId: 'org-1', endpointId: 'ep-http' }),
    );
  });

  it('retries once on 5xx and succeeds when the retry returns 200', async () => {
    sqlMock.mockResolvedValueOnce([
      {
        id: 'ep-1',
        url: 'https://hooks.example.com/retry',
        secret: 'whsec_xpe_secret_retry',
        events: ['audition.completed'],
      },
    ]);

    fetchMock
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
      .mockResolvedValueOnce(new Response('OK', { status: 200 }));

    const result = await dispatchOrgWebhookEvent('org-1', 'audition.completed', {
      submissionId: 'sub-2',
    });

    expect(result).toEqual({ attempted: 1, delivered: 1, failed: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries once on network error and counts failure if retry also fails', async () => {
    sqlMock.mockResolvedValueOnce([
      {
        id: 'ep-net',
        url: 'https://hooks.example.com/neterr',
        secret: 'whsec_xpe_secret_net',
        events: ['certificate.earned'],
      },
    ]);

    fetchMock
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockRejectedValueOnce(new TypeError('still down'));

    const result = await dispatchOrgWebhookEvent('org-1', 'certificate.earned', {
      certCode: 'XPE-1111-2222',
    });

    expect(result).toEqual({ attempted: 1, delivered: 0, failed: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(logMock).toHaveBeenCalledWith(
      'warn',
      'webhook.delivery_failed',
      expect.objectContaining({ orgId: 'org-1', endpointId: 'ep-net' }),
    );
  });

  it('does NOT retry on 4xx responses', async () => {
    sqlMock.mockResolvedValueOnce([
      {
        id: 'ep-4xx',
        url: 'https://hooks.example.com/gone',
        secret: 'whsec_xpe_secret_4xx',
        events: ['certificate.earned'],
      },
    ]);

    fetchMock.mockResolvedValueOnce(new Response('Gone', { status: 410 }));

    const result = await dispatchOrgWebhookEvent('org-1', 'certificate.earned', {
      certCode: 'XPE-3333-4444',
    });

    expect(result).toEqual({ attempted: 1, delivered: 0, failed: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never throws to caller when DB query rejects', async () => {
    sqlMock.mockRejectedValueOnce(new Error('DB connection lost'));

    const result = await dispatchOrgWebhookEvent('org-1', 'audition.completed', {
      submissionId: 'sub-err',
    });

    expect(result).toEqual({ attempted: 0, delivered: 0, failed: 0 });
    expect(logMock).toHaveBeenCalledWith(
      'warn',
      'webhook.dispatch_failed',
      expect.objectContaining({ orgId: 'org-1', event: 'audition.completed' }),
    );
  });
});
