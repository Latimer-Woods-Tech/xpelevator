import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
const css = read('src/app/globals.css');
const layout = read('src/app/layout.tsx');
const script = read('public/skin-theme.js');

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf('\n}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]] = m[2].toLowerCase();
  return out;
}
const paper = block(':root');
const dark = block(':root[data-mode="dark"]');

function lum(hex: string) {
  const c = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('main-street/main-warm skin', () => {
  it('sets data-skin on <html>', () => {
    expect(layout).toContain('data-skin="main-street/main-warm"');
  });

  it('uses the certified palettes', () => {
    expect(paper).toMatchObject({ bg: '#fdfaf6', surface: '#f4ece1', ink: '#25201b', muted: '#5f544a', line: '#e3d6c4', brand: '#9a3412', accent: '#115e59' });
    expect(dark).toMatchObject({ bg: '#1c1417', surface: '#2a1d22', ink: '#f6ece8', muted: '#cbb4b2', line: '#42303a', brand: '#e6b8a2', accent: '#d98aa0' });
  });

  it('uses the editorial zero-CDN font stack', () => {
    expect(css).toContain('"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif');
    expect(css).toContain('"Avenir Next", "Segoe UI", Helvetica, sans-serif');
    expect(css).not.toMatch(/https?:\/\//);
    for (const src of [css, layout]) {
      expect(src).not.toMatch(/next\/font\/google|fonts\.googleapis|fonts\.gstatic|typekit|cdn\./i);
    }
  });

  it('has no pure white/black literals in shared skin CSS', () => {
    expect(css).not.toMatch(/#(fff|ffffff|000|000000)\b/i);
    expect(css).not.toMatch(/rgba?\(\s*(255,\s*255,\s*255|0,\s*0,\s*0)/i);
  });

  it.each([
    ['paper', paper],
    ['dark', dark],
  ])('meets WCAG AA (>=4.5) in %s', (_n, p) => {
    const pairs: [string, string][] = [];
    for (const bg of ['bg', 'surface']) {
      for (const fg of ['ink', 'muted', 'brand', 'accent']) pairs.push([fg, bg]);
    }
    for (const [fg, bg] of pairs) expect(ratio(p[fg], p[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    expect(ratio(p['brand-contrast'] ?? paper['brand-contrast'], p.brand)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('status accents & public-page contrast rules', () => {
  const statusMap = { ok: 'studio-emerald', warn: 'studio-amber', danger: 'studio-crimson', tungsten: 'studio-tungsten' } as const;

  it.each([
    ['paper', paper],
    ['dark', dark],
  ])('status accents meet WCAG AA (>=4.5) on bg and surface in %s', (_n, p) => {
    for (const token of Object.values(statusMap)) {
      const fg = p[token] ?? paper[token];
      for (const bg of ['bg', 'surface']) {
        expect(ratio(fg, p[bg]), `${token} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it.each([
    ['paper', paper],
    ['dark', dark],
  ])('solid danger/brand buttons keep readable contrast text in %s', (_n, p) => {
    const contrast = p['brand-contrast'] ?? paper['brand-contrast'];
    expect(ratio(contrast, p['studio-crimson'] ?? paper['studio-crimson'])).toBeGreaterThanOrEqual(4.5);
    expect(ratio(contrast, p['brand-strong'] ?? paper['brand-strong'])).toBeGreaterThanOrEqual(4.5);
  });

  it('exposes theme aliases for the status and neutral tokens', () => {
    for (const a of ['muted', 'accent', 'line', 'ok', 'warn', 'danger']) {
      expect(css).toContain(`--color-${a}: var(`);
    }
  });

  const publicFiles = [
    'src/app/page.tsx', 'src/app/pricing/page.tsx', 'src/app/privacy/page.tsx', 'src/app/terms/page.tsx',
    'src/app/resources/page.tsx', 'src/app/library/page.tsx', 'src/app/sales/page.tsx', 'src/app/not-found.tsx',
    'src/app/error.tsx', 'src/app/verify/[certCode]/page.tsx', 'src/app/audition/[slug]/page.tsx',
    'src/app/auth/signin/page.tsx', 'src/app/embed/[scenarioId]/page.tsx', 'src/components/ui/feedback.tsx',
    'src/components/ui/index.tsx', 'src/components/ui/PortfolioFooter.tsx', 'src/components/ui/TopNav.tsx',
    'src/components/ui/WorkspaceSubNav.tsx', 'src/components/EmbedPracticeWidget.tsx', 'src/components/ThresholdBreath.tsx',
    'src/app/cx/page.tsx', 'src/app/practitioner/page.tsx', 'src/app/login/page.tsx', 'src/components/MobileLoginHandoff.tsx',
  ];
  const darkOnly = /(?<![\w-])(?:[a-z-]+:)*(?:bg|text|border|from|via|to|placeholder)-(?:black|white|(?:slate|zinc|gray|neutral|stone)-\d+|(?:blue|emerald|amber|rose|red|sky)-\d+)(?:\/\d+)?(?![\w-])/;

  it.each(publicFiles)('%s has no hardcoded dark-only palette utilities', (f) => {
    const src = read(f);
    for (const [i, line] of src.split('\n').entries()) {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      if (/gradient-to-r from-warn/.test(line)) continue;
      expect(line, `${f}:${i + 1}`).not.toMatch(darkOnly);
    }
  });

  // Scan whole JSX opening tags / className strings (multiline-safe), not single lines.
  it.each(publicFiles)('%s pairs every solid brand/danger background with brand-contrast text', (f) => {
    const src = read(f);
    const solid = /(?<![\w:-])bg-(?:brand|danger)(?![\w/-])/;
    // Every className="..." / '...' / `...` literal, or JSX tag span, that contains a solid bg.
    const spans = [...src.matchAll(/<[A-Za-z][\s\S]*?>(?=\s*[\n<{A-Za-z])|(['"`])((?:(?!\1)[\s\S])*?)\1/g)].map((m) => m[0]);
    for (const span of spans) {
      if (solid.test(span)) expect(span, `${f}: ${span.slice(0, 120)}`).toMatch(/text-brand-contrast/);
    }
    // Belt and braces: any className attribute/literal with the solid bg, wherever it appears.
    for (const m of src.matchAll(/className=(?:\{`([\s\S]*?)`\}|"([^"]*)"|\{'([^']*)'\})/g)) {
      const v = m[1] ?? m[2] ?? m[3] ?? '';
      if (solid.test(v)) expect(v, `${f}: ${v.slice(0, 120)}`).toMatch(/text-brand-contrast/);
    }
  });

  it('enumerates every non-protected public page under src/app', () => {
    const protectedRoutes = ['account', 'admin', 'analytics', 'operator', 'sessions', 'simulate'];
    const pages = execSync('find src/app -name page.tsx', { cwd: root, encoding: 'utf8' })
      .split('\n').filter(Boolean).map((p) => p.replace(/\\/g, '/'));
    for (const p of pages) {
      const seg = p.split('/')[2];
      if (protectedRoutes.includes(seg)) continue;
      expect(publicFiles, `${p} missing from publicFiles scan`).toContain(p);
    }
  });
});

describe('composited translucent warning contrast', () => {
  function hexMix(fg: string, bg: string, a: number) {
    return '#' + [1, 3, 5].map((i) => Math.round(parseInt(fg.slice(i, i + 2), 16) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, '0')).join('');
  }
  it.each([['paper', paper], ['dark', dark]])('text-warn on bg-warn/15 over bg, surface, and line >= 4.5 in %s', (_n, p) => {
    const warn = p['studio-amber'] ?? paper['studio-amber'];
    for (const base of ['bg', 'surface', 'line']) {
      expect(ratio(warn, hexMix(warn, p[base], 0.15)), `warn/15 on ${base}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('uses bg-warn/15 alpha as asserted', () => {
    expect(read('src/components/ThresholdBreath.tsx')).toContain('bg-warn/15');
    expect(read('src/components/ui/WorkspaceSubNav.tsx')).toContain('bg-warn/15');
  });
});

describe('no-JS dark fallback parity', () => {
  it('prefers-color-scheme fallback defines the exact dark variable set', () => {
    const fallback = block(':root:not([data-mode="paper"])');
    expect(Object.keys(dark).length).toBeGreaterThanOrEqual(12);
    expect(fallback).toEqual(dark);
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-mode="paper"\]\)/);
  });
});

function makeEnv(opts: { stored?: string; throwStorage?: boolean; dark?: boolean }) {
  const attrs: Record<string, string> = {};
  const meta: Record<string, string> = {};
  const listeners: Array<() => void> = [];
  const store: Record<string, string> = opts.stored ? { 'lwt-skin-mode': opts.stored } : {};
  const mq = {
    matches: !!opts.dark,
    addEventListener: (_: string, fn: () => void) => listeners.push(fn),
  };
  const metaEl = { setAttribute: (k: string, v: string) => (meta[k] = v) };
  const win: Record<string, unknown> = {
    matchMedia: () => mq,
    localStorage: {
      getItem: (k: string) => {
        if (opts.throwStorage) throw new Error('blocked');
        return store[k] ?? null;
      },
      setItem: (k: string, v: string) => {
        if (opts.throwStorage) throw new Error('blocked');
        store[k] = v;
      },
    },
    dispatchEvent: () => true,
    CustomEvent: class {},
  };
  const ctx = {
    window: win,
    CustomEvent: class {},
    document: {
      documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) },
      querySelector: () => metaEl,
      head: null,
    },
  };
  vm.runInNewContext(script, ctx);
  const skin = win.lwtSkin as { setMode(m: string): void; getMode(): string };
  return { attrs, meta, store, mq, listeners, skin };
}

describe('/skin-theme.js', () => {
  it('is loaded as an external script, not inline', () => {
    expect(layout).toContain('src="/skin-theme.js"');
    expect(layout).toContain('strategy="beforeInteractive"');
  });

  it('restores a stored mode on load and sets theme-color', () => {
    const e = makeEnv({ stored: 'dark' });
    expect(e.attrs['data-mode']).toBe('dark');
    expect(e.meta.content).toBe('#1c1417');
  });

  it('System follows matchMedia and reacts to live change events', () => {
    const e = makeEnv({ dark: false });
    expect(e.attrs['data-mode']).toBe('paper');
    e.mq.matches = true;
    e.listeners.forEach((f) => f());
    expect(e.attrs['data-mode']).toBe('dark');
    expect(e.meta.content).toBe('#1c1417');
  });

  it('explicit Paper/Dark persist and ignore OS changes', () => {
    const e = makeEnv({ dark: true });
    e.skin.setMode('paper');
    expect(e.store['lwt-skin-mode']).toBe('paper');
    expect(e.attrs['data-mode']).toBe('paper');
    expect(e.meta.content).toBe('#fdfaf6');
    e.listeners.forEach((f) => f());
    expect(e.attrs['data-mode']).toBe('paper');
  });

  it('keeps explicit mode pinned in memory when localStorage throws', () => {
    const e = makeEnv({ throwStorage: true, dark: false });
    e.skin.setMode('dark');
    expect(e.skin.getMode()).toBe('dark');
    expect(e.attrs['data-mode']).toBe('dark');
    e.mq.matches = false;
    e.listeners.forEach((f) => f());
    expect(e.attrs['data-mode']).toBe('dark');
  });
});
