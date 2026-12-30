import type { Metadata } from 'next';
import Link from 'next/link';
import { auth, signOut } from '@/auth';
import { PageShell, Container, Card, ButtonLink } from '@/components/ui';
import { TopNav } from '@/components/ui/TopNav';
import { PortfolioFooter } from '@/components/ui/PortfolioFooter';
import { AccountSettingsCard } from '@/components/AccountSettingsCard';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Account & Data Controls — XPElevator',
  description:
    'Manage your XPElevator account, download your personal data archive, generate mobile app tokens, or permanently delete your account and practice history.',
};

export default async function AccountPage() {
  const session = await auth();

  async function handleSignOut() {
    'use server';
    await signOut({ redirectTo: '/auth/signin' });
  }

  return (
    <PageShell>
      <TopNav user={session?.user} signOutAction={session?.user ? handleSignOut : undefined} />
      <main className="py-14">
        <Container size="md">
          <div className="mb-8">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
              Account &amp; Privacy Controls
            </p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight text-white">
              Account &amp; Data Deletion
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              Export your practice history, connect the XPElevator iOS or Android app,
              or permanently erase your account.
            </p>
          </div>

          {session?.user?.id ? (
            <AccountSettingsCard
              userEmail={session.user.email ?? null}
              userName={session.user.name ?? null}
            />
          ) : (
            <Card className="space-y-4 p-6 sm:p-8">
              <h2 className="text-lg font-semibold text-white">
                Sign in to manage or delete your account
              </h2>
              <p className="text-sm leading-relaxed text-slate-300">
                To download your personal JSON archive or permanently delete your
                XPElevator account, sessions, transcripts, and readiness
                certificates, sign in below and select{' '}
                <strong className="text-white">Delete My Account</strong>. You can
                also delete your account directly from the Profile tab inside the
                XPElevator iOS or Android app.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <ButtonLink href="/auth/signin?callbackUrl=%2Faccount" variant="primary" size="md">
                  Sign in to Account Controls
                </ButtonLink>
                <Link
                  href="/privacy"
                  className="text-xs font-medium text-slate-300 hover:text-white transition-colors"
                >
                  Read Privacy Policy &rarr;
                </Link>
              </div>
            </Card>
          )}
        </Container>
      </main>
      <PortfolioFooter />
    </PageShell>
  );
}
