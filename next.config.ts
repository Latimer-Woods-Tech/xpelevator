import type { NextConfig } from "next";
import path from "path";

// ── Security headers (Phase 2 3/3) ──────────────────────────────────────────
// Applied to every response the OpenNext worker renders (HTML documents + API
// route handlers). Rationale for each directive:
//
//  • CSP — nonce-less on purpose (a next.config header list cannot mint a
//    per-request nonce). Next.js 15 App Router emits INLINE hydration/streaming
//    scripts, so a nonce-less enforcing policy must still permit 'unsafe-inline'
//    for scripts or the live site white-screens. 'unsafe-eval' is NOT required:
//    a production Next build ships no eval()/Function() on the client (that is a
//    dev-only Fast-Refresh/HMR need), and this app pulls in no eval-based client
//    library. Dropping it removes the most dangerous script-src bypass. Verified
//    two ways: (1) the built client bundle greps to ZERO eval()/Function() call
//    sites across every shipped chunk; (2) a real browser (Chromium) loads the
//    landing + /pricing + /auth/signin pages against a production `next start`
//    under this exact header and they render + hydrate clean — no page errors,
//    no CSP violations (the header is confirmed enforcing: a cross-origin
//    <script> IS blocked). This still delivers the other real wins —
//    `frame-ancestors 'none'` (clickjacking),
//    `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, and a
//    locked-down `connect-src` (the app makes NO client-side cross-origin fetches
//    today; all Groq/Telnyx calls are server-side). Tightening further to a
//    nonce-based CSP (drop 'unsafe-inline' too) via middleware is tracked
//    follow-up debt (needs the per-request nonce threaded through hydration).
//  • script-src / connect-src — permits Cloudflare Web Analytics beacon
//    (`https://static.cloudflareinsights.com` script, `https://cloudflareinsights.com`
//    beacon reporting). SSE (/api/chat) is same-origin; when Phase E1 adds
//    browser-side ElevenLabs/Deepgram streaming, extend connect-src/media-src.
//  • media-src blob: — voice-mode audio playback uses blob URLs.
//  • Permissions-Policy — microphone=(self) MUST stay: browser voice mode uses
//    getUserMedia/Web Speech. Everything else is denied.
const BASE_CSP_DIRECTIVES = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
  "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://cloudflareinsights.com",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "upgrade-insecure-requests",
];

const CSP = [
  ...BASE_CSP_DIRECTIVES.slice(0, 3),
  "frame-ancestors 'none'",
  ...BASE_CSP_DIRECTIVES.slice(3),
].join("; ");

const EMBED_CSP = [
  ...BASE_CSP_DIRECTIVES.slice(0, 3),
  "frame-ancestors *",
  ...BASE_CSP_DIRECTIVES.slice(3),
].join("; ");

const SHARED_SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(self), geolocation=(), payment=()",
  },
];

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP },
  { key: "X-Frame-Options", value: "DENY" },
  ...SHARED_SECURITY_HEADERS,
];

const EMBED_SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: EMBED_CSP },
  ...SHARED_SECURITY_HEADERS,
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        // All non-embed routes stay strictly protected against clickjacking.
        source: "/((?!embed(?:/|$)).*)",
        headers: SECURITY_HEADERS,
      },
      {
        // Embeddable practice widget routes allow iframe embedding.
        source: "/embed/:path*",
        headers: EMBED_SECURITY_HEADERS,
      },
    ];
  },
  // Required for OpenNext/Cloudflare Pages: generates .next/standalone/ which
  // OpenNext copies and bundles into the CF Worker.
  output: "standalone",
  // Suppress "multiple lockfiles detected" warning when running inside a
  // monorepo root (WSL workspace). Points Next.js at the correct project root.
  outputFileTracingRoot: path.join(__dirname),
  // Force-include packages that Next.js standalone trace misses.
  // @prisma/adapter-neon and @neondatabase/serverless are not auto-traced
  // because they're dynamic adapter dependencies; without this, the
  // OpenNext esbuild pass cannot find them and they're absent from the
  // CF Workers bundle, causing every DB call to fail at runtime.
  outputFileTracingIncludes: {
    '/**': [
      './node_modules/@prisma/adapter-neon/**',
      './node_modules/@neondatabase/serverless/**',
      './node_modules/@prisma/driver-adapter-utils/**',
      './node_modules/postgres-array/**',
    ],
  },
  // Required for Cloudflare Pages static image delivery
  images: {
    unoptimized: true,
  },
  // `next` is pinned to ~16.3.8 in package.json on purpose. Next 16.4 reads
  // .next/server/preview-props.json when the server starts, and
  // @opennextjs/cloudflare 1.20.10 doesn't inline that manifest. On Workers
  // every request then throws "Unexpected loadManifest(...preview-props.json)
  // call!" (CF error 1101), which is how #287 failed the preview gate.
  // Lift the pin only after a `wrangler pages dev` run of the OpenNext bundle
  // returns 200 on a 16.4+ build.
  //
  // Next 16 no longer runs ESLint during `next build` (and removed the
  // `eslint` config key), so the old `eslint.ignoreDuringBuilds` is gone;
  // `npm run lint` is the lint gate, as before.
  //
  // ── WASM support (prepare for CF Workers deployment) ──────────────────────
  // When BL-045 (CF build) is resolved, the production build may switch to
  // @prisma/client/wasm for the CF Workers runtime. Required then.
  // Harmless to keep during local dev (asyncWebAssembly is inert if no .wasm imports).
  // Next 16 defaults `next build` to Turbopack and refuses a custom webpack
  // config there, so package.json's `build` passes `--webpack` to keep the
  // bundler this app (and its OpenNext/Cloudflare worker build) ships with.
  webpack: (config) => {
    config.experiments = {
      ...config.experiments,
      asyncWebAssembly: true,
      layers: true,
    };
    return config;
  },
};

export default nextConfig;
