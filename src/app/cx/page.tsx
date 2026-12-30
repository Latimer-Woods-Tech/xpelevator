import type { Metadata } from 'next';
import { PageShell, Container, Card, Badge, ButtonLink } from '@/components/ui';
import { TopNav } from '@/components/ui/TopNav';
import { PortfolioFooter } from '@/components/ui/PortfolioFooter';
import { getPublicPackCatalog } from '@/lib/scenario-packs';

export const dynamic = 'force-static';
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Contact Center & Front-Desk CX — XPElevator',
  description:
    'Real phone, voice, and chat rehearsal for contact centers and front-desk teams. Train calm de-escalation and verify readiness with auditable /10 scorecards.',
};

const CX_PACK_IDS = new Set(['saas-support-essentials', 'retail-frontline-care']);

export default function CxLandingPage() {
  const catalog = getPublicPackCatalog();
  const cxPacks = catalog.packs.filter((p) => CX_PACK_IDS.has(p.id));

  return (
    <PageShell>
      <TopNav />

      <main className="py-16">
        <Container size="lg">
          {/* Hero */}
          <section className="text-center max-w-3xl mx-auto mb-16">
            <Badge tone="brand" className="mb-4">
              Contact center &amp; front-desk CX
            </Badge>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight mb-5">
              Prove your agents can handle an angry caller before they pick up
            </h1>
            <p className="text-lg text-slate-300 mb-8">
              New hires should not practice de-escalation on paying customers. Train your team
              across real phone calls, browser voice, and live chat—and keep clear proof that
              every agent met the bar.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <ButtonLink href="/#sandbox" variant="primary" size="md">
                Try a live call or chat
              </ButtonLink>
              <ButtonLink href="/library" variant="secondary" size="md">
                Browse CX packs
              </ButtonLink>
              <ButtonLink href="/pricing" variant="ghost" size="md">
                See seat pricing
              </ButtonLink>
            </div>
          </section>

          {/* 3-card CX rehearsal strip */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-16">
            <Card className="p-6">
              <h2 className="text-lg font-semibold mb-2">Phone + voice + chat</h2>
              <p className="text-sm text-slate-300">
                Rehearse the exact channels your desk works every day—live phone calls with
                interruptions, browser voice, and fast-moving support chat.
              </p>
            </Card>
            <Card className="p-6">
              <h2 className="text-lg font-semibold mb-2">De-escalation proof</h2>
              <p className="text-sm text-slate-300">
                Every session produces a /10 scorecard linked to the transcript so supervisors can
                verify empathy, policy clarity, and next steps before go-live.
              </p>
            </Card>
            <Card className="p-6">
              <h2 className="text-lg font-semibold mb-2">Fast ramp for new hires</h2>
              <p className="text-sm text-slate-300">
                Run ten realistic customer escalations in a single afternoon instead of waiting
                weeks for tough calls to show up in the queue.
              </p>
            </Card>
          </section>

          {/* Included CX packs */}
          <section className="mb-16">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-6">
              <div>
                <h2 className="text-2xl font-semibold">Starter CX packs ready on day one</h2>
                <p className="text-sm text-slate-400">
                  Billing disputes, broken integrations, late returns, and upset guests—ready to
                  assign as soon as you open your workspace.
                </p>
              </div>
              <ButtonLink href="/library" variant="secondary" size="sm">
                See all {catalog.packs.length} packs
              </ButtonLink>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {cxPacks.map((pack) => (
                <Card key={pack.id} className="p-6 flex flex-col">
                  <p className="text-xs text-brand-soft mb-1">{pack.vertical}</p>
                  <h3 className="text-lg font-semibold mb-2">{pack.name}</h3>
                  <p className="text-xs text-slate-300 mb-4 flex-1">{pack.description}</p>
                  <ul className="space-y-1.5 border-t border-surface-border pt-3 text-xs text-slate-300">
                    {pack.scenarios.map((s) => (
                      <li key={s.key} className="flex items-center justify-between gap-2">
                        <span>{s.name}</span>
                        <span className="text-slate-400">
                          {s.type} · {s.difficulty}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              ))}
            </div>
          </section>

          {/* Bottom CTA */}
          <Card className="p-8 text-center">
            <h2 className="text-2xl font-semibold mb-2">
              Give your front desk calm under pressure
            </h2>
            <p className="text-sm text-slate-300 max-w-xl mx-auto mb-6">
              Run a sample support call in the sandbox, inspect our scenario packs, or sign in to
              set up your team workspace.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <ButtonLink href="/#sandbox" variant="primary" size="md">
                Try the sandbox
              </ButtonLink>
              <ButtonLink href="/pricing" variant="secondary" size="md">
                View pricing
              </ButtonLink>
              <ButtonLink href="/auth/signin" variant="ghost" size="md">
                Sign in
              </ButtonLink>
            </div>
          </Card>
        </Container>
      </main>

      <PortfolioFooter />
    </PageShell>
  );
}
