'use client';

import Link from 'next/link';
import { signIn } from 'next-auth/react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, useEffect, useRef, Suspense } from 'react';
import type { PublicBranding } from '@/lib/branding';

// Client-facing white-label sign-in surface (issue #16, Phase 4, R-050 + R-055).
// Supports Email Magic Link (primary), Google OAuth, and GitHub OAuth.
// Automatically verifies `?email=...&token=...` links on arrival.
function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get('callbackUrl') ?? '/';
  const orgSlug = searchParams.get('org');
  const emailParam = searchParams.get('email');
  const tokenParam = searchParams.get('token');
  const intentParam = searchParams.get('intent');

  const [email, setEmail] = useState(emailParam ?? '');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [devPreviewUrl, setDevPreviewUrl] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(Boolean(emailParam && tokenParam));
  const [error, setError] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [githubLoading, setGithubLoading] = useState(false);
  const [branding, setBranding] = useState<PublicBranding | null>(null);
  const verifiedRef = useRef(false);

  // Load operator branding if visiting via `?org=<slug>` or an operator subdomain.
  // Skip `/api/branding/by-host` on default apex hosts (e.g. xpelevator.com) to
  // avoid an expected 404 console/network error on every sign-in visit.
  useEffect(() => {
    let cancelled = false;
    const host = typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
    const isDefaultHost =
      host === 'xpelevator.com' ||
      host === 'www.xpelevator.com' ||
      host === 'localhost' ||
      host === '127.0.0.1';
    if (!orgSlug && isDefaultHost) return;

    const url = orgSlug
      ? `/api/branding/${encodeURIComponent(orgSlug)}`
      : '/api/branding/by-host';
    fetch(url)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PublicBranding | null) => {
        if (!cancelled && data) setBranding(data);
      })
      .catch(() => {
        /* brand read is best-effort — keep the default presentation */
      });
    return () => {
      cancelled = true;
    };
  }, [orgSlug]);

  // Automatically verify magic-link query params (`?email=...&token=...`).
  useEffect(() => {
    if (!emailParam || !tokenParam || verifiedRef.current) return;
    verifiedRef.current = true;
    setVerifying(true);
    setError(null);

    signIn('magic-link', {
      email: emailParam,
      token: tokenParam,
      intent: intentParam ?? '',
      callbackUrl,
      redirect: false,
    })
      .then((res) => {
        if (res?.error) {
          setVerifying(false);
          setError('That sign-in link is expired or invalid. Enter your email to get a new one.');
          return;
        }
        router.push(res?.url ?? callbackUrl);
      })
      .catch(() => {
        setVerifying(false);
        setError('Something went wrong while signing you in. Please request a new link.');
      });
  }, [emailParam, tokenParam, intentParam, callbackUrl, router]);

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;
    setSending(true);
    setError(null);
    setSent(false);
    setDevPreviewUrl(null);

    try {
      const res = await fetch('/api/auth/magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: trimmed,
          ...(intentParam ? { intent: intentParam } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        devPreviewUrl?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not send your sign-in link. Please try again.');
      } else {
        setSent(true);
        if (data.devPreviewUrl) {
          setDevPreviewUrl(data.devPreviewUrl);
        }
      }
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleGoogle = async () => {
    setGoogleLoading(true);
    await signIn('google', { callbackUrl });
    setGoogleLoading(false);
  };

  const handleGitHub = async () => {
    setGithubLoading(true);
    await signIn('github', { callbackUrl });
    setGithubLoading(false);
  };

  const primary = branding?.primaryColor ?? null;
  const accent = branding?.accentColor ?? null;
  const primaryBtnStyle = primary ? { backgroundColor: primary } : undefined;

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 text-white flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          {branding?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- external operator logo; https-only + length-capped at write time
            <img
              src={branding.logoUrl}
              alt={branding.displayName ?? 'Organization logo'}
              className="mx-auto mb-4 h-12 w-auto max-w-[220px] object-contain"
            />
          ) : null}
          <h1 className="text-4xl font-bold mb-2">
            <Link href="/" className="hover:opacity-90 transition-opacity">
              {branding?.displayName ? (
                <span>{branding.displayName}</span>
              ) : (
                <>
                  XP
                  <span className="text-blue-400" style={accent ? { color: accent } : undefined}>
                    Elevator
                  </span>
                </>
              )}
            </Link>
          </h1>
          <p className="text-slate-400 text-sm">
            {intentParam === 'operator'
              ? 'Sign in to set up your training workspace'
              : 'Sign in to start your practice'}
          </p>
        </div>

        {verifying ? (
          <div className="p-6 rounded-xl bg-slate-800/80 border border-slate-700 text-center">
            <p className="text-sm text-slate-200 font-medium">Checking your sign-in link…</p>
            <p className="text-xs text-slate-400 mt-1">You will be signed in automatically.</p>
          </div>
        ) : (
          <>
            {error ? (
              <div
                role="alert"
                className="mb-5 p-3.5 rounded-xl bg-red-950/60 border border-red-700/70 text-red-200 text-xs"
              >
                {error}
              </div>
            ) : null}

            {sent ? (
              <div className="mb-6 p-4 rounded-xl bg-emerald-950/60 border border-emerald-700/70 text-emerald-100 text-sm">
                <p className="font-semibold mb-1">Check your email</p>
                <p className="text-xs text-emerald-200">
                  We sent a one-click sign-in link to <strong>{email.trim()}</strong>. It works for
                  15 minutes.
                </p>
                {devPreviewUrl ? (
                  <p className="mt-3 pt-3 border-t border-emerald-800 text-xs">
                    Dev preview:{' '}
                    <a href={devPreviewUrl} className="underline text-blue-300 break-all">
                      Open sign-in link
                    </a>
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Primary: Email Magic Link */}
            <form onSubmit={handleMagicLink} className="space-y-3 mb-6">
              <div>
                <label htmlFor="email" className="block text-sm text-slate-300 mb-1">
                  Work or personal email
                </label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full px-4 py-3 rounded-xl bg-slate-800 border border-slate-600 focus:border-blue-500 focus:outline-none text-sm transition-colors"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={sending || !email.trim()}
                style={primaryBtnStyle}
                className="w-full px-5 py-3 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 disabled:cursor-not-allowed rounded-xl text-sm font-semibold transition-colors"
              >
                {sending ? 'Sending link…' : 'Email me a sign-in link'}
              </button>
            </form>

            <div className="flex items-center gap-4 mb-6">
              <div className="flex-1 h-px bg-slate-700" />
              <span className="text-slate-400 text-xs">or continue with</span>
              <div className="flex-1 h-px bg-slate-700" />
            </div>

            <div className="space-y-3">
              {/* Google */}
              <button
                type="button"
                onClick={handleGoogle}
                disabled={googleLoading}
                className="w-full flex items-center justify-center gap-3 px-5 py-3 rounded-xl bg-slate-800 border border-slate-600 hover:border-blue-500 transition-all text-sm font-medium disabled:opacity-60"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                {googleLoading ? 'Redirecting…' : 'Continue with Google'}
              </button>

              {/* GitHub */}
              <button
                type="button"
                onClick={handleGitHub}
                disabled={githubLoading}
                className="w-full flex items-center justify-center gap-3 px-5 py-3 rounded-xl bg-slate-800 border border-slate-600 hover:border-blue-500 transition-all text-sm font-medium disabled:opacity-60"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 2C6.477 2 2 6.477 2 12c0 4.418 2.865 8.166 6.839 9.489.5.092.682-.217.682-.482 0-.237-.009-.868-.013-1.703-2.782.604-3.369-1.342-3.369-1.342-.454-1.155-1.11-1.463-1.11-1.463-.908-.62.069-.607.069-.607 1.003.07 1.531 1.03 1.531 1.03.892 1.529 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.11-4.555-4.943 0-1.091.39-1.984 1.029-2.683-.103-.253-.446-1.27.098-2.647 0 0 .84-.269 2.75 1.026A9.578 9.578 0 0 1 12 6.836c.85.004 1.705.115 2.504.337 1.909-1.295 2.747-1.026 2.747-1.026.546 1.377.203 2.394.1 2.647.64.699 1.028 1.592 1.028 2.683 0 3.842-2.339 4.687-4.566 4.935.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .267.18.578.688.48C19.138 20.163 22 16.418 22 12c0-5.523-4.477-10-10-10z" />
                </svg>
                {githubLoading ? 'Redirecting…' : 'Continue with GitHub'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense>
      <SignInForm />
    </Suspense>
  );
}
