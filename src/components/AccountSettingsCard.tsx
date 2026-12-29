'use client';

import { useState } from 'react';

interface AccountSettingsCardProps {
  userEmail: string | null;
  userName: string | null;
}

export function AccountSettingsCard({
  userEmail,
  userName,
}: AccountSettingsCardProps) {
  const [mobileToken, setMobileToken] = useState<string | null>(null);
  const [minting, setMinting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleMintMobileToken() {
    setError(null);
    setMinting(true);
    try {
      const res = await fetch('/api/mobile/auth/token', { method: 'POST' });
      const data = (await res.json().catch(() => null)) as {
        token?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.token) {
        setError(data?.error ?? 'Could not generate a mobile token.');
        return;
      }
      setMobileToken(data.token);
    } catch {
      setError('Network error while generating mobile token.');
    } finally {
      setMinting(false);
    }
  }

  async function handleCopyToken() {
    if (!mobileToken) return;
    try {
      await navigator.clipboard.writeText(mobileToken);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Could not copy automatically—select the token box and copy.');
    }
  }

  async function handleDeleteAccount() {
    setError(null);
    setDeleting(true);
    try {
      const res = await fetch('/api/me', { method: 'DELETE' });
      const data = (await res.json().catch(() => null)) as {
        deleted?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.deleted) {
        setError(data?.error ?? 'Could not delete your account. Please try again.');
        setDeleting(false);
        return;
      }
      setDeleted(true);
      window.location.href = '/api/auth/signout?callbackUrl=%2F';
    } catch {
      setError('Network error while deleting your account.');
      setDeleting(false);
    }
  }

  if (deleted) {
    return (
      <div className="studio-glass rounded-2xl p-6 text-center space-y-3">
        <h2 className="text-lg font-semibold text-white">Account Deleted</h2>
        <p className="text-sm text-slate-300">
          Your personal profile, practice sessions, transcripts, and scorecards have
          been permanently erased.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Profile & Data Export */}
      <section className="studio-glass rounded-2xl p-6 space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
            Account &amp; Pass
          </p>
          <h2 className="mt-1 text-lg font-semibold text-white">
            {userName || 'XPElevator Member'}
          </h2>
          {userEmail && <p className="text-sm text-slate-400">{userEmail}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <a
            href="/api/me/export"
            className="rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 px-4 py-2.5 text-xs font-semibold text-white transition-colors"
          >
            Download My Data (JSON)
          </a>

          <button
            type="button"
            onClick={handleMintMobileToken}
            disabled={minting}
            className="rounded-xl bg-amber-300/15 hover:bg-amber-300/25 border border-amber-300/35 px-4 py-2.5 text-xs font-semibold text-amber-200 transition-colors disabled:opacity-50"
          >
            {minting ? 'Generating…' : 'Generate Mobile App Token'}
          </button>
        </div>

        {mobileToken && (
          <div className="rounded-xl border border-white/10 bg-black/45 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">
                1-hour iOS / Android Bearer Token
              </span>
              <button
                type="button"
                onClick={handleCopyToken}
                className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
              >
                {copied ? 'Copied!' : 'Copy Token'}
              </button>
            </div>
            <input
              type="text"
              readOnly
              aria-label="Mobile bearer token"
              value={mobileToken}
              className="w-full rounded-lg border border-white/10 bg-black/60 px-3 py-2 font-mono text-xs text-slate-200"
            />
          </div>
        )}
      </section>

      {/* Permanent Account Deletion */}
      <section className="rounded-2xl border border-rose-500/30 bg-rose-950/20 p-6 space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-rose-300">
            Permanent Erasure
          </p>
          <h2 className="mt-1 text-lg font-semibold text-white">
            Delete Account &amp; Practice Data
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-300">
            Permanently deletes your user profile, all simulation sessions, turn
            transcripts, rubric scores, and readiness certificates. This action
            cannot be undone.
          </p>
        </div>

        {!confirmDelete ? (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="rounded-xl border border-rose-500/45 bg-rose-500/15 hover:bg-rose-500/25 px-4 py-2.5 text-xs font-semibold text-rose-200 transition-colors"
          >
            Delete My Account…
          </button>
        ) : (
          <div className="rounded-xl border border-rose-500/40 bg-black/50 p-4 space-y-3">
            <p className="text-xs font-medium text-rose-200">
              Are you sure? Your account and all practice transcripts will be erased
              immediately.
            </p>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteAccount}
                className="rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50"
              >
                {deleting ? 'Deleting permanently…' : 'Yes, Permanently Delete Account'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(false)}
                className="rounded-xl border border-white/15 px-4 py-2 text-xs font-medium text-slate-300 hover:text-white transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="text-xs text-rose-300">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
