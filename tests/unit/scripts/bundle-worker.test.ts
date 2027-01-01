import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

// Regression: /skin-theme.js and /og-image.png (both in public/) 404'd in prod
// because bundle-worker.js only proxied an allowlist of paths to env.ASSETS.
// This runs the real script against a fixture worker.js and executes the
// injected handler, so it fails if public/ files are not served from ASSETS.
function buildHandler() {
  const root = mkdtempSync(join(tmpdir(), 'bw-'));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, '.open-next'));
  copyFileSync(resolve('scripts/bundle-worker.js'), join(root, 'scripts/bundle-worker.js'));
  writeFileSync(
    join(root, '.open-next/worker.js'),
    'export default { async fetch(request, env) {\n  const url = new URL(request.url);\n  return new Response("next");\n} };\n',
  );
  execFileSync('node', [join(root, 'scripts/bundle-worker.js')], { stdio: 'pipe' });
  const out = readFileSync(join(root, '.open-next/assets/_worker.js'), 'utf8');
  const m = out.match(/\/\/ BEGIN static-asset-proxy([\s\S]*?)\/\/ END static-asset-proxy/);
  expect(m, 'injected static-asset-proxy block').toBeTruthy();
  const AsyncFn = Object.getPrototypeOf(async () => {}).constructor;
  return new AsyncFn('url', 'request', 'env', m![1]) as (u: URL, r: Request, e: unknown) => Promise<Response | undefined>;
}

async function serve(path: string, assets: Set<string>) {
  const fn = buildHandler();
  const req = new Request('https://xpelevator.com' + path);
  const env = {
    ASSETS: { fetch: async (r: Request) => assets.has(new URL(r.url).pathname) ? new Response('asset') : new Response('nf', { status: 404 }) },
  };
  const res = await fn(new URL(req.url), req, env);
  return res ? await res.text() : 'next';
}

describe('bundle-worker static asset proxy', () => {
  const assets = new Set(['/skin-theme.js', '/og-image.png', '/_next/static/a.js', '/favicon.ico']);
  it('serves public/ files from ASSETS', async () => {
    expect(await serve('/skin-theme.js', assets)).toBe('asset');
    expect(await serve('/og-image.png', assets)).toBe('asset');
    expect(await serve('/favicon.ico', assets)).toBe('asset');
    expect(await serve('/_next/static/a.js', assets)).toBe('asset');
  });
  it('falls through to Next for routes, api, and missing files', async () => {
    expect(await serve('/dashboard', assets)).toBe('next');
    expect(await serve('/api/x.json', assets)).toBe('next');
    expect(await serve('/missing.png', assets)).toBe('next');
  });
  it('public/ files the fix relies on exist', () => {
    expect(existsSync('public/skin-theme.js')).toBe(true);
    expect(existsSync('public/og-image.png')).toBe(true);
  });
});
