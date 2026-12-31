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
const light = block(':root[data-mode="light"]');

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
    const withoutLight = css.replace(/:root\[data-mode="light"\] \{[\s\S]*?\n\}/, '');
    expect(withoutLight).not.toMatch(/#(fff|ffffff|000|000000)\b/i);
    expect(css).not.toMatch(/rgba?\(\s*(255,\s*255,\s*255|0,\s*0,\s*0)/i);
  });

  it.each([
    ['paper', paper],
    ['light', light],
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
    ['light', light],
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
  it.each([['paper', paper], ['light', light], ['dark', dark]])('text-warn on bg-warn/15 over bg, surface, and line >= 4.5 in %s', (_n, p) => {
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
    const fallback = block(':root:not([data-mode="paper"]):not([data-mode="light"])');
    expect(Object.keys(dark).length).toBeGreaterThanOrEqual(12);
    expect(fallback).toEqual(dark);
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-mode="paper"\]\):not\(\[data-mode="light"\]\)/);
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

// ---- Law 6 fixes: pinned sandbox, badge tones, 4-mode toggle ----
const mix = (fg: string, bg: string, a: number) =>
  '#' + [1, 3, 5].map((i) => Math.round(parseInt(fg.slice(i, i + 2), 16) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, '0')).join('');

describe('SandboxChallenge pinned dark surface', () => {
  const src = read('src/components/SandboxChallenge.tsx');
  const pinBlock = block('.skin-pin-dark');
  const tw: Record<string, string> = {
    white: '#ffffff', black: '#000000', 'slate-100': '#f1f5f9', 'slate-200': '#e2e8f0', 'slate-300': '#cbd5e1',
    'slate-400': '#94a3b8', 'slate-900': '#0f172a', 'slate-950': '#020617', 'amber-200': '#fde68a', 'amber-300': '#fcd34d',
    'emerald-300': '#6ee7b7', 'emerald-400': '#34d399', 'emerald-500': '#10b981', 'emerald-700': '#047857',
    'rose-200': '#fecdd3', 'rose-950': '#4c0519',
  };

  it('pins the #sandbox section to the dark token set in every mode', () => {
    expect(src).toMatch(/id="sandbox"[\s\S]*?skin-pin-dark/);
    for (const k of Object.keys(dark)) expect(pinBlock[k], k).toBe(dark[k]);
    expect(css).toMatch(/\.skin-pin-dark \{[\s\S]*?--surface-border: var\(--line\)/);
  });

  it('removed known sub-AA classes', () => {
    expect(src).not.toMatch(/text-slate-[56]00|placeholder-slate-[56]00|bg-emerald-600|opacity-75/);
  });

  // [label, fg, background layers bottom->top as [color, alpha]]
  const base: [string, number] = [dark.surface, 1];
  const cases: [string, string, [string, number][]][] = [
    ['heading white', tw.white, [base]],
    ['kicker amber-300', tw['amber-300'], [base]],
    ['slate-300 text', tw['slate-300'], [base]],
    ['slate-400 on black/25', tw['slate-400'], [base, [tw.black, 0.25]]],
    ['slate-400 on black/35 brief', tw['slate-400'], [base, [tw.black, 0.35]]],
    ['slate-400 separator on black/35', tw['slate-400'], [base, [tw.black, 0.35]]],
    ['slate-300 on black/45 thread', tw['slate-300'], [base, [tw.black, 0.45]]],
    ['customer bubble slate-100', tw['slate-100'], [base, [tw.black, 0.45], [tw['slate-900'], 0.9]]],
    ['typing amber-200', tw['amber-200'], [base, [tw.black, 0.45], [tw['slate-900'], 0.9]]],
    ['user bubble white/emerald-700', tw.white, [[tw['emerald-700'], 1]]],
    ['textarea white on black/50', tw.white, [base, [tw.black, 0.45], [tw.black, 0.5]]],
    ['placeholder slate-400', tw['slate-400'], [base, [tw.black, 0.45], [tw.black, 0.5]]],
    ['error rose-200', tw['rose-200'], [base, [tw.black, 0.45], [tw['rose-950'], 0.5]]],
    ['submit slate-950 on emerald-500', tw['slate-950'], [[tw['emerald-500'], 1]]],
    ['submit hover slate-950 on emerald-400', tw['slate-950'], [[tw['emerald-400'], 1]]],
    ['active tab white', tw.white, [base, [tw['amber-300'], 0.1]]],
    ['active tab badge amber-200', tw['amber-200'], [base, [tw['amber-300'], 0.1], [tw['amber-300'], 0.2]]],
    ['inactive tab badge slate-400', tw['slate-400'], [base, [tw.black, 0.25], [tw.white, 0.05]]],
    ['phone icon emerald-300', tw['emerald-300'], [base, [tw.black, 0.35], [tw['emerald-500'], 0.15]]],
    ['turn pill slate-300', tw['slate-300'], [base, [tw.white, 0.05]]],
    ['scorecard slate-200 on black/60', tw['slate-200'], [base, [tw.black, 0.6]]],
    ['scorecard tertiary amber-300', tw['amber-300'], [base, [tw.black, 0.6], [tw['amber-300'], 0.05]]],
    ['scorecard slate-400 label', tw['slate-400'], [base, [tw.black, 0.6], [tw.white, 0.03]]],
    ['copy button white', tw.white, [base, [tw.black, 0.6], [tw.white, 0.05]]],
    ['wholesale link slate-200', tw['slate-200'], [base, [tw.black, 0.6]]],
  ];
  it.each(cases)('%s >= 4.5:1', (_l, fg, layers) => {
    let bg = layers[0][0];
    for (const [c, a] of layers.slice(1)) bg = mix(c, bg, a);
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Badge tones', () => {
  const src = read('src/components/ui/index.tsx');
  const tones = src.match(/BADGE_TONES[^{]*\{([\s\S]*?)\n\};/)![1];
  const tone = (n: string) => tones.match(new RegExp(`${n}: '([^']+)'`))![1];
  const fgToken: Record<string, string> = {
    foreground: 'ink', brand: 'brand', ok: 'studio-emerald', warn: 'studio-amber', danger: 'studio-crimson',
  };
  const bgToken: Record<string, string> = { surface: 'surface', line: 'line' };

  it('defines all 5 tones with opaque backgrounds', () => {
    for (const n of ['neutral', 'brand', 'success', 'warning', 'danger']) {
      expect(tone(n), n).toMatch(/(?:^|\s)bg-(?:surface|line)(?:\s|$)/);
      expect(tone(n), n).not.toMatch(/bg-[a-z-]+\/\d+/);
    }
  });

  it.each([['light', light], ['paper', paper], ['dark', dark]])('every tone >= 4.5:1 in %s', (_n, p) => {
    for (const n of ['neutral', 'brand', 'success', 'warning', 'danger']) {
      const cls = tone(n);
      const fg = cls.match(/(?:^|\s)text-([a-z]+)(?:\s|$)/)![1];
      const bg = cls.match(/(?:^|\s)bg-([a-z]+)(?:\s|$)/)![1];
      expect(ratio(p[fgToken[fg]] ?? paper[fgToken[fg]], p[bgToken[bg]]), `${n} (${cls})`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('four-mode toggle', () => {
  it('toggle offers System, Light, Paper, Dark', () => {
    const t = read('src/components/AppearanceToggle.tsx');
    for (const l of ['System', 'Light', 'Paper', 'Dark']) expect(t).toContain(`label: '${l}'`);
  });
  it('light tokens are crisp white', () => {
    expect(light.bg).toBe('#ffffff');
    expect(light.surface).toBe('#f7f3ed');
  });
  it('stored light restores on a dark OS', () => {
    const e = makeEnv({ stored: 'light', dark: true });
    expect(e.attrs['data-mode']).toBe('light');
    expect(e.attrs['data-mode-pref']).toBe('light');
    expect(e.meta.content).toBe('#ffffff');
    e.listeners.forEach((f) => f());
    expect(e.attrs['data-mode']).toBe('light');
  });
  it.each(['system', 'light', 'paper', 'dark'])('setMode(%s) persists', (m) => {
    const e = makeEnv({ dark: true });
    e.skin.setMode(m);
    expect(e.store['lwt-skin-mode']).toBe(m);
    expect(e.skin.getMode()).toBe(m);
    expect(e.attrs['data-mode']).toBe(m === 'system' ? 'dark' : m);
  });
  it('ignores invalid modes', () => {
    const e = makeEnv({ dark: false });
    e.skin.setMode('sepia');
    expect(e.skin.getMode()).toBe('system');
  });
});

describe('placeholder contrast', () => {
  it('global ::placeholder uses --muted at full opacity, with a pinned-dark override', () => {
    expect(css).toMatch(/input::placeholder,\s*textarea::placeholder\s*\{\s*color:\s*var\(--muted\);\s*opacity:\s*1;/);
    expect(css).toMatch(/\.skin-pin-dark input::placeholder,\s*\.skin-pin-dark textarea::placeholder\s*\{\s*color:\s*#cbb4b2;\s*opacity:\s*1;/);
  });
  it.each([['light', light], ['paper', paper], ['dark', dark]])('muted placeholder >= 4.5:1 on bg, surface and line in %s', (_n, p) => {
    const muted = p.muted ?? paper.muted;
    for (const k of ['bg', 'surface', 'line']) {
      expect(ratio(muted, p[k] ?? paper[k]), `${_n} muted on ${k}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('pinned-dark placeholder >= 4.5:1 on dark bg, surface and line', () => {
    for (const k of ['bg', 'surface', 'line']) expect(ratio('#cbb4b2', dark[k])).toBeGreaterThanOrEqual(4.5);
  });
  it('signin email input (bg-line) placeholder passes in all modes', () => {
    expect(read('src/app/auth/signin/page.tsx')).toMatch(/placeholder="you@company\.com"\s+className="[^"]*bg-line/);
    for (const p of [light, paper, dark]) expect(ratio(p.muted ?? paper.muted, p.line ?? paper.line)).toBeGreaterThanOrEqual(4.5);
  });
  it('no placeholder-slate-400/500 utilities remain; slate-300 on slate-700 passes', () => {
    const out = execSync(`grep -rEl "placeholder-slate-[45]00" src || true`, { cwd: root }).toString();
    expect(out.trim()).toBe('');
    expect(ratio('#cbd5e1', '#334155')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('fixed dark-background fields', () => {
  const fields: Array<[string, string]> = [['slate-700', '#334155'], ['slate-800', '#1e293b'], ['slate-900', '#0f172a']];
  it('global rule covers fixed dark fields with AA text and placeholder', () => {
    expect(css).toMatch(/\[class\*="bg-slate-7"\][^{]*\{\s*color:\s*#f6ece8;/);
    expect(css).toMatch(/\[class\*="bg-slate-9"\][^{]*::placeholder\s*\{\s*color:\s*#cbd5e1;\s*opacity:\s*1;/);
  });
  it.each(fields)('text and placeholder >= 4.5:1 on %s (rule is mode-independent: Light, Paper, Dark)', (_n, bg) => {
    expect(ratio('#f6ece8', bg)).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#cbd5e1', bg)).toBeGreaterThanOrEqual(4.5);
  });
  it('compiler card and operator fields declare text-white placeholder-slate-300', () => {
    const cc = read('src/components/ScenarioCompilerCard.tsx').split('\n');
    const op = read('src/app/operator/page.tsx').split('\n');
    for (const n of [442, 450]) expect(cc[n - 1]).toMatch(/text-white placeholder-slate-300/);
    for (const n of [338, 914, 1019, 1031]) expect(op[n - 1]).toMatch(/text-white placeholder-slate-300/);
  });
});
