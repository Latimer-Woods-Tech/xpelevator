import { describe, it, expect } from 'vitest';
import nextConfig from '../../next.config';

function parseCspDirectives(csp: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...values] = trimmed.split(/\s+/);
    directives.set(name, values);
  }
  return directives;
}

describe('next.config security headers & CSP', () => {
  it('allows Cloudflare Insights beacon in script-src and connect-src while preserving strict directives', async () => {
    expect(typeof nextConfig.headers).toBe('function');
    const rules = await nextConfig.headers!();

    const defaultRule = rules.find((r) => r.source === '/((?!embed(?:/|$)).*)');
    const embedRule = rules.find((r) => r.source === '/embed/:path*');
    expect(defaultRule).toBeDefined();
    expect(embedRule).toBeDefined();

    const defaultCsp = defaultRule!.headers.find(
      (h) => h.key === 'Content-Security-Policy',
    )?.value;
    const embedCsp = embedRule!.headers.find(
      (h) => h.key === 'Content-Security-Policy',
    )?.value;
    expect(defaultCsp).toBeDefined();
    expect(embedCsp).toBeDefined();

    const directives = parseCspDirectives(defaultCsp!);
    expect(directives.get('default-src')).toEqual(["'self'"]);
    expect(directives.get('base-uri')).toEqual(["'self'"]);
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
    expect(directives.get('form-action')).toEqual(["'self'"]);
    expect(directives.get('script-src')).toEqual([
      "'self'",
      "'unsafe-inline'",
      'https://static.cloudflareinsights.com',
    ]);
    expect(directives.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directives.get('img-src')).toEqual(["'self'", 'data:', 'blob:']);
    expect(directives.get('font-src')).toEqual(["'self'", 'data:']);
    expect(directives.get('connect-src')).toEqual([
      "'self'",
      'https://cloudflareinsights.com',
    ]);
    expect(directives.get('media-src')).toEqual(["'self'", 'blob:']);
    expect(directives.get('worker-src')).toEqual(["'self'", 'blob:']);
    expect(directives.get('manifest-src')).toEqual(["'self'"]);
    expect(directives.get('upgrade-insecure-requests')).toEqual([]);

    // Ensure no wildcard, unsafe-eval, or workers.dev leaks into the default CSP.
    expect(defaultCsp).not.toContain('*');
    expect(defaultCsp).not.toContain('unsafe-eval');
    expect(defaultCsp).not.toContain('workers.dev');

    // Embed route inherits the same strict script-src/connect-src while allowing iframe embedding.
    const embedDirectives = parseCspDirectives(embedCsp!);
    expect(embedDirectives.get('frame-ancestors')).toEqual(['*']);
    expect(embedDirectives.get('script-src')).toEqual([
      "'self'",
      "'unsafe-inline'",
      'https://static.cloudflareinsights.com',
    ]);
    expect(embedDirectives.get('connect-src')).toEqual([
      "'self'",
      'https://cloudflareinsights.com',
    ]);
    expect(embedCsp).not.toContain('unsafe-eval');
    expect(embedCsp).not.toContain('workers.dev');
  });

  it('retains companion security headers on default and embed routes', async () => {
    const rules = await nextConfig.headers!();
    const defaultRule = rules.find((r) => r.source === '/((?!embed(?:/|$)).*)')!;
    const embedRule = rules.find((r) => r.source === '/embed/:path*')!;

    const headerMap = (headers: Array<{ key: string; value: string }>) =>
      new Map(headers.map((h) => [h.key, h.value]));

    const def = headerMap(defaultRule.headers);
    expect(def.get('X-Frame-Options')).toBe('DENY');
    expect(def.get('X-Content-Type-Options')).toBe('nosniff');
    expect(def.get('Strict-Transport-Security')).toContain('max-age=31536000');
    expect(def.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(def.get('Permissions-Policy')).toContain('microphone=(self)');

    const emb = headerMap(embedRule.headers);
    expect(emb.has('X-Frame-Options')).toBe(false);
    expect(emb.get('X-Content-Type-Options')).toBe('nosniff');
  });
});
