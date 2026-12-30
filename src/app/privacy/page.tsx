import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell, Container, Card } from '@/components/ui';
import { TopNav } from '@/components/ui/TopNav';
import { PortfolioFooter } from '@/components/ui/PortfolioFooter';

export const dynamic = 'force-static';
export const revalidate = 3600;

export const metadata: Metadata = {
  title: 'Privacy Policy — XPElevator',
  description:
    'How XPElevator handles account data, ephemeral spoken voice rehearsal, PII redaction, data export, and self-service permanent account deletion.',
};

export default function PrivacyPolicyPage() {
  return (
    <PageShell>
      <TopNav />
      <main className="py-14">
        <Container size="md">
          <div className="mb-8">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
              Privacy &amp; Data Protection
            </p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Privacy Policy
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              Effective December 29, 2026 &middot; Latimer-Woods Tech LLC
            </p>
          </div>

          <Card className="space-y-6 p-6 text-sm leading-relaxed text-slate-300 sm:p-8">
            <section className="space-y-2">
              <h2 className="text-base font-semibold text-white">
                1. What XPElevator Collects
              </h2>
              <p>
                When you create or join an XPElevator workspace on the web, iOS, or
                Android, we store only the minimum records required to operate your
                practice studio:
              </p>
              <ul className="list-disc space-y-1.5 pl-5 text-slate-300">
                <li>
                  <strong className="text-white">Account identity:</strong> your email
                  address, display name, workspace role, and assigned organization.
                </li>
                <li>
                  <strong className="text-white">Practice transcripts &amp; scorecards:</strong>{' '}
                  written turn transcripts, `/10` rubric scores, turn-latency timing,
                  and optional readiness certificates you choose to issue.
                </li>
                <li>
                  <strong className="text-white">Workspace billing metadata:</strong>{' '}
                  subscription plan tier and seat status processed via Stripe (payment
                  card numbers never touch XPElevator servers).
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-white">
                2. Ephemeral Spoken Voice &amp; Microphone Audio
              </h2>
              <p>
                During spoken browser or mobile voice practice, microphone audio is
                streamed <strong className="text-white">strictly in memory</strong> to
                convert your spoken reply into text and to stream spoken customer
                responses back to your device:
              </p>
              <ul className="list-disc space-y-1.5 pl-5 text-slate-300">
                <li>
                  <strong className="text-white">Zero raw audio storage at rest:</strong>{' '}
                  XPElevator does not save raw microphone recordings to database tables
                  or object storage, and every voice API response carries{' '}
                  <code className="text-xs text-amber-200">
                    Cache-Control: no-store, private
                  </code>
                  .
                </li>
                <li>
                  <strong className="text-white">Zero subprocessor model training:</strong>{' '}
                  upstream speech synthesis and speech-to-text requests explicitly
                  disable request history logging and opt out of vendor model-improvement
                  programs.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-white">
                3. Automatic PII Redaction When Compiling Scenarios
              </h2>
              <p>
                When workspace managers paste sample call notes into the Scenario
                Compiler, emails, phone numbers, Social Security patterns, and payment
                card sequences are automatically redacted before scenario generation.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-white">
                4. Self-Service Data Export &amp; Permanent Account Deletion
              </h2>
              <p>
                You own your personal practice history and can export or permanently
                erase it at any time without waiting on support:
              </p>
              <ul className="list-disc space-y-1.5 pl-5 text-slate-300">
                <li>
                  <strong className="text-white">Download your data:</strong> sign in at{' '}
                  <Link href="/account" className="text-amber-300 hover:underline">
                    xpelevator.com/account
                  </Link>{' '}
                  to download a complete JSON archive of your profile, sessions, and
                  scorecards.
                </li>
                <li>
                  <strong className="text-white">Delete your account (Web, iOS &amp; Android):</strong>{' '}
                  use <strong className="text-white">Delete Account &amp; Data</strong>{' '}
                  directly inside the iOS or Android app (Profile tab) or on the web at{' '}
                  <Link href="/account" className="text-amber-300 hover:underline">
                    xpelevator.com/account
                  </Link>
                  . Deletion immediately and permanently removes your user profile,
                  practice sessions, turn messages, scores, and readiness certificates
                  (anonymized security and billing audit-trail entries without personal
                  content are retained solely for fraud prevention and accounting
                  compliance).
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold text-white">5. Contact</h2>
              <p>
                Questions regarding privacy, data protection, or workspace compliance
                may be sent to{' '}
                <a
                  href="mailto:privacy@xpelevator.com"
                  className="text-amber-300 hover:underline"
                >
                  privacy@xpelevator.com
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
