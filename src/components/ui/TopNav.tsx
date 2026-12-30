/**
 * Persistent top navigation — unified 3-surface Midnight Studio chrome:
 *   Call Stage (/simulate) · Game Tape (/sessions) · Workspace (/admin)
 *
 * All legacy routes (/analytics, /library, /operator, /pricing) remain 100%
 * live and bookmarkable; the top bar stays focused on three clear surfaces
 * across both desktop and 390px mobile viewports.
 */
import React from 'react';
import Link from 'next/link';
import { Wordmark, Button, ButtonLink } from './index';

export interface TopNavUser {
  name?: string | null;
}

export const TOP_NAV_SURFACES: ReadonlyArray<{ href: string; label: string }> = [
  { href: '/simulate', label: 'Call Stage' },
  { href: '/sessions', label: 'Game Tape' },
  { href: '/admin', label: 'Workspace' },
];

export function TopNav({
  user,
  signOutAction,
}: {
  user?: TopNavUser | null;
  signOutAction?: () => void | Promise<void>;
}) {
  return (
    <header className="studio-glass border-x-0 border-t-0">
      <nav
        aria-label="Primary"
        className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6"
      >
        <div className="flex items-center gap-4 sm:gap-6 min-w-0">
          <Link href="/" aria-label="XPElevator home" className="shrink-0">
            <Wordmark className="text-sm" />
          </Link>
          <div className="hidden items-center gap-1 rounded-full border border-white/10 bg-black/30 p-1 sm:flex">
            {TOP_NAV_SURFACES.map((s) => (
              <Link
                key={s.href}
                href={s.href}
                className="rounded-full px-3.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                {s.label}
              </Link>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          {user ? (
            <>
              <span className="hidden text-sm text-slate-300 sm:inline">
                {user.name}
              </span>
              {signOutAction && (
                <form action={signOutAction}>
                  <Button type="submit" variant="danger" size="sm">
                    Sign out
                  </Button>
                </form>
              )}
            </>
          ) : (
            <ButtonLink href="/auth/signin" variant="primary" size="sm">
              Sign in
            </ButtonLink>
          )}
        </div>
      </nav>

      {/* Compact 3-surface bar on narrow mobile viewports (390px iPhone) */}
      <div className="flex items-center justify-center gap-1.5 border-t border-white/5 px-4 py-2 sm:hidden">
        {TOP_NAV_SURFACES.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            className="flex-1 rounded-full border border-white/10 bg-black/30 px-2.5 py-1.5 text-center text-xs font-medium text-slate-200 transition-colors hover:border-amber-300/40 hover:text-white"
          >
            {s.label}
          </Link>
        ))}
      </div>
    </header>
  );
}
