import type { Metadata } from 'next';
import { PageShell, Container, Card, Badge, ButtonLink } from '@/components/ui';
import { TopNav } from '@/components/ui/TopNav';
import { PortfolioFooter } from '@/components/ui/PortfolioFooter';
import { getPublicPackCatalog } from '@/lib/scenario-packs';

export const dynamic = 'force-static';
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Fractional Sales Trainers & Consultancies — XPElevator',
  description:
    'White-label practice workspaces for sales trainers and consultancies. Wholesale $9/$19/$39 per seat/mo, realistic buyer rehearsal, and auditable /10 PDF scorecards.',
};

const SALES_PACK_IDS = new Set([
  'inbound-sales-discovery',
  'sales-motivation-mastery',
  'sales-floor-coaching',
]);

export default function SalesLandingPage() {
  const catalog = getPublicPackCatalog();
  const salesPacks = catalog.packs.filter((p) => SALES_PACK_IDS.has(p.id));

  return (
    <PageShell>
      <TopNav />

      <main className="py-16">
        <Container size="lg">
          {/* Hero */}
          <section className="text-center max-w-3xl mx-auto mb-16">
            <Badge tone="brand" className="mb-4">
              For fractional sales trainers &amp; consultancies
            </Badge>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight mb-5">
              Give every client team a safe place to practice before live calls
            </h1>
            <p className="text-lg text-slate-300 mb-8">
              Stop watching reps burn real pipeline to learn objection handling. Give clients your
              own branded practice studio at wholesale rates of $9, $19, or $39 per seat/mo, with
              auditable /10 PDF scorecards that prove coaching works.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <ButtonLink href="/#sandbox" variant="primary" size="md">
                Try the live sandbox
              </ButtonLink>
              <ButtonLink href="/pricing" variant="secondary" size="md">
                See wholesale pricing
              </ButtonLink>
              <ButtonLink href="/auth/signin" variant="ghost" size="md">
                Sign in as operator
              </ButtonLink>
            </div>
          </section>

          {/* 3-card wholesale & proof strip */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-16">
            <Card className="p-6">
              <p className="text-xs uppercase tracking-widest text-brand-soft mb-1">
                Wholesale margins
              </p>
              <h2 className="text-lg font-semibold mb-2">$9 / $19 / $39 per seat/mo</h2>
              <p className="text-sm text-slate-300">
                Pick chat, browser voice, or full live phone calls. You buy seats wholesale and set
                your own retail price inside every client retainer.
              </p>
            </Card>
            <Card className="p-6">
              <p className="text-xs uppercase tracking-widest text-brand-soft mb-1">
                Your brand first
              </p>
              <h2 className="text-lg font-semibold mb-2">White-label client workspaces</h2>
              <p className="text-sm text-slate-300">
                Spin up an isolated workspace for each client company, load your own playbooks or
                our starter packs, and invite reps in minutes.
              </p>
            </Card>
            <Card className="p-6">
              <p className="text-xs uppercase tracking-widest text-brand-soft mb-1">
                Proof for the VP
              </p>
              <h2 className="text-lg font-semibold mb-2">Auditable /10 PDF scorecards</h2>
              <p className="text-sm text-slate-300">
                Every call and chat earns a /10 score tied to the exact transcript lines—easy to
                export as a clean PDF for client check-ins.
              </p>
            </Card>
          </section>

          {/* Ready-to-sell sales packs */}
          <section className="mb-16">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-6">
              <div>
                <h2 className="text-2xl font-semibold">Day-one sales packs included</h2>
                <p className="text-sm text-slate-400">
                  Import a ready-made pack into any client workspace, then customize it to match
                  their playbook.
                </p>
              </div>
              <ButtonLink href="/library" variant="secondary" size="sm">
                Full pack library
              </ButtonLink>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {salesPacks.map((pack) => (
                <Card key={pack.id} className="p-6 flex flex-col">
                  <p className="text-xs text-brand-soft mb-1">{pack.vertical}</p>
                  <h3 className="text-lg font-semibold mb-2">{pack.name}</h3>
                  <p className="text-xs text-slate-300 mb-4 flex-1">{pack.description}</p>
                  <p className="text-xs text-slate-400 border-t border-surface-border pt-3">
                    {pack.scenarioCount} scenarios · {pack.modalities.join(', ')}
                  </p>
                </Card>
              ))}
            </div>
          </section>

          {/* Bottom CTA */}
          <Card className="p-8 text-center">
            <h2 className="text-2xl font-semibold mb-2">
              Launch your next client cohort today
            </h2>
            <p className="text-sm text-slate-300 max-w-xl mx-auto mb-6">
              Test a discovery or price-objection call in the sandbox, review the starter packs, or
              open your operator workspace.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <ButtonLink href="/#sandbox" variant="primary" size="md">
                Try the sandbox
              </ButtonLink>
              <ButtonLink href="/library" variant="secondary" size="md">
                View scenario packs
              </ButtonLink>
              <ButtonLink href="/pricing" variant="ghost" size="md">
                Compare tiers
              </ButtonLink>
            </div>
          </Card>
        </Container>
      </main>

      <PortfolioFooter />
    </PageShell>
  );
}
