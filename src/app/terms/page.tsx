import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell, Container, Card } from '@/components/ui';
import { TopNav } from '@/components/ui/TopNav';
import { PortfolioFooter } from '@/components/ui/PortfolioFooter';

export const dynamic = 'force-static';
export const revalidate = 3600;

export const metadata: Metadata = {
  title: 'Terms of Service — XPElevator',
  description:
    'Terms governing XPElevator customer-conversation practice workspaces, seats, white-label operator reselling, and account management.',
};

export default function TermsOfServicePage() {
  return (
    <PageShell>
      <TopNav />
      <main className="py-14">
        <Container size="md">
          <div className="mb-8">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
              Workspace Agreement
            </p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Terms of Service
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              Effective December 29, 2026 &middot; Latimer-Woods Tech LLC
            </p>
          </div>

          <Card className="space-y-6 p-6 text-sm leading-relaxed text-slate-300 sm:p-8">
            <section className="space-y-2">
              <h2 className="text-base font-semibold text-white">
                1. Purpose of the Service
              </h2>
              <p>
                XPElevator provides simulated customer-conversation rehearsal across
                text chat, browser and mobile spoken voice, and live phone practice so
                sales, support, and independent practitioners can sharpen high-stakes
                communication skills. Practice scorecards and coaching notes are
                training feedback only and do not constitute legal, medical, financial,
                or employment advice.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-white">
                2. Accounts, Workspaces &amp; Acceptable Use
              </h2>
              <p>
                You are responsible for keeping your sign-in credentials and mobile
                access tokens confidential. You agree not to submit unlawful content,
                real payment-card numbers, government identification numbers, or
                automated traffic designed to abuse speech synthesis, transcription, or
                telephony endpoints.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-white">
                3. Seat Plans &amp; White-Label Operators
              </h2>
              <p>
                Workspace seat plans are billed to the subscribing organization on the
                web as described at{' '}
                <Link href="/pricing" className="text-amber-300 hover:underline">
                  xpelevator.com/pricing
                </Link>
                . White-label operators who resell client workspaces via Stripe Connect
                are responsible for first-line client support and accurate retail
                disclosures to their client organizations.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-white">
                4. Cancellation &amp; Self-Service Account Deletion
              </h2>
              <p>
                You may stop using XPElevator and permanently delete your personal
                account and practice history at any time in the mobile app or at{' '}
                <Link href="/account" className="text-amber-300 hover:underline">
                  xpelevator.com/account
                </Link>
                . Details on data handling and erasure are set out in our{' '}
                <Link href="/privacy" className="text-amber-300 hover:underline">
                  Privacy Policy
                </Link>
                .
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-white">5. Contact</h2>
              <p>
                Support and legal inquiries may be directed to{' '}
                <a
                  href="mailto:support@xpelevator.com"
                  className="text-amber-300 hover:underline"
                >
                  support@xpelevator.com
                </a>
                .
              </p>
            </section>
          </Card>
        </Container>
      </main>
      <PortfolioFooter />
    </PageShell>
  );
}
