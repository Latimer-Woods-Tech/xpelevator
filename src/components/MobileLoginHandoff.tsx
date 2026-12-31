'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

interface MobileLoginHandoffProps {
  token: string;
  userEmail: string | null;
  autoLaunch?: boolean;
}

export function MobileLoginHandoff({
  token,
  userEmail,
  autoLaunch = false,
}: MobileLoginHandoffProps) {
  const [copied, setCopied] = useState(false);
  const deepLink = `xpelevator://auth?token=${encodeURIComponent(token)}`;

  useEffect(() => {
    if (!autoLaunch) return;
    const timer = setTimeout(() => {
      window.location.href = deepLink;
    }, 250);
    return () => clearTimeout(timer);
  }, [autoLaunch, deepLink]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // manual fallback box is shown below
    }
  }

  return (
    <div className="studio-glass mx-auto max-w-md rounded-3xl p-7 text-center space-y-5">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-warn">
        Mobile Pass Ready
      </p>
      <h1 className="text-2xl font-bold text-foreground">Return to XPElevator</h1>
      <p className="text-sm text-muted">
        Signed in{userEmail ? ` as ${userEmail}` : ''}. Tap below to open the
        XPElevator mobile app directly.
      </p>

      <a
        href={deepLink}
        className="block w-full rounded-2xl bg-brand hover:bg-brand-strong px-5 py-3.5 text-sm font-semibold text-brand-contrast transition-colors"
      >
        Open XPElevator App
      </a>

      <div className="border-t border-line pt-4 text-left space-y-2">
        <div className="flex items-center justify-between text-xs text-muted">
          <span>Or copy token manually</span>
          <button
            type="button"
            onClick={handleCopy}
            className="text-warn hover:underline font-medium"
          >
            {copied ? 'Copied!' : 'Copy token'}
          </button>
        </div>
        <input
          type="text"
          readOnly
          aria-label="Mobile access token"
          value={token}
          className="w-full rounded-xl border border-line bg-surface px-3 py-2 font-mono text-xs text-muted"
        />
      </div>

      <div className="pt-1">
        <Link href="/simulate" className="text-xs text-muted hover:text-foreground">
          Continue on the web instead &rarr;
        </Link>
      </div>
    </div>
  );
}
