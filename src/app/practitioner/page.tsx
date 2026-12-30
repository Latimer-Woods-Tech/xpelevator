import type { Metadata } from 'next';
import { PageShell, Container, Card, Badge, ButtonLink } from '@/components/ui';
import { TopNav } from '@/components/ui/TopNav';
import { PortfolioFooter } from '@/components/ui/PortfolioFooter';
import { getPublicPackCatalog, type SimulationType } from '@/lib/scenario-packs';

export const dynamic = 'force-static';
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'SelfPrime Practitioner Practice Studio — XPElevator',
  description:
    'Safe practice for coaches, readers, and independent practitioners. Rehearse ethical boundaries, skeptical clients, and package conversations over chat, voice, and phone.',
};

const MODALITY_LABEL: Record<SimulationType, string> = {
  CHAT: 'Text chat',
  VOICE: 'Browser voice',
  PHONE: 'Live phone',
};

export default function PractitionerLandingPage() {
  const catalog = getPublicPackCatalog();
  const pack = catalog.packs.find((p) => p.id === 'selfprime-practitioner-mastery');

  return (
    <PageShell>
      <TopNav />

      <main className="py-16">
        <Container size="lg">
          {/* Hero */}
          <section className="text-center max-w-3xl mx-auto mb-16">
            <Badge tone="brand" className="mb-4">
              SelfPrime⭐ Practitioner Practice Studio
            </Badge>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight mb-5">
              Practice the hard client conversations before a real booking
            </h1>
            <p className="text-lg text-slate-300 mb-8">
              When a client asks for a medical guarantee, pushes past your hours, or hesitates on an
              ongoing package, your words matter. Rehearse real chat, voice, and phone sessions with
              lifelike simulated clients and get clear feedback right away.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <ButtonLink href="/#sandbox" variant="primary" size="md">
                Try a live demo
              </ButtonLink>
              <ButtonLink href="/auth/signin" variant="secondary" size="md">
                Open your studio
              </ButtonLink>
              <a
                href="https://selfprime.net"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-foreground transition-colors"
              >
                Visit SelfPrime →
              </a>
            </div>
          </section>

          {/* 3-card value strip */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-16">
            <Card className="p-6">
              <h2 className="text-lg font-semibold mb-2">Clear ethical boundaries</h2>
              <p className="text-sm text-slate-300">
                Practice saying no to medical, legal, or financial guarantees in calm, caring words
                that keep the client safe and grounded.
              </p>
            </Card>
            <Card className="p-6">
              <h2 className="text-lg font-semibold mb-2">Warmth with firm pricing</h2>
              <p className="text-sm text-slate-300">
                Handle requests for free extra minutes and late-night texts without feeling guilty
                or sounding cold.
              </p>
            </Card>
            <Card className="p-6">
              <h2 className="text-lg font-semibold mb-2">Confidence on packages</h2>
              <p className="text-sm text-slate-300">
                Guide happy first-session clients into multi-session packages with honest questions
                and zero sales pressure.
              </p>
            </Card>
          </section>

          {/* Featured pack preview */}
          {pack && (
            <section className="mb-16">
              <Card className="p-8">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <div>
                    <p className="text-xs uppercase tracking-widest text-brand-soft mb-1">
                      Featured SelfPrime⭐ pack
                    </p>
                    <h2 className="text-2xl font-semibold">{pack.name}</h2>
                  </div>
                  <Badge tone="neutral">{pack.role}</Badge>
                </div>
                <p className="text-sm text-slate-300 mb-6">{pack.description}</p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                  {pack.scenarios.map((scenario) => (
                    <div
                      key={scenario.key}
                      className="rounded-lg border border-surface-border bg-slate-900/50 p-4"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <h3 className="text-sm font-semibold">{scenario.name}</h3>
                        <span className="text-xs text-slate-400">
                          {MODALITY_LABEL[scenario.type]} · {scenario.difficulty}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300">{scenario.summary}</p>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-surface-border pt-5">
                  <p className="text-xs text-slate-400">
                    Four realistic sessions across chat, browser voice, and live phone.
                  </p>
                  <div className="flex items-center gap-3">
                    <ButtonLink href="/library" variant="secondary" size="sm">
                      Browse all {catalog.packs.length} packs
                    </ButtonLink>
                    <ButtonLink href="/pricing" variant="primary" size="sm">
                      See practitioner plans
                    </ButtonLink>
                  </div>
                </div>
              </Card>
            </section>
          )}

          {/* Bottom CTA */}
          <Card className="p-8 text-center">
            <h2 className="text-2xl font-semibold mb-2">
              Ready to sharpen every session?
            </h2>
            <p className="text-sm text-slate-300 max-w-xl mx-auto mb-6">
              Run a free practice session in two minutes, check our full pack library, or connect
              with your SelfPrime⭐ practitioner workspace.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <ButtonLink href="/#sandbox" variant="primary" size="md">
                Start in the sandbox
              </ButtonLink>
              <ButtonLink href="/library" variant="secondary" size="md">
                Explore the library
              </ButtonLink>
              <ButtonLink href="/pricing" variant="ghost" size="md">
                View pricing
              </ButtonLink>
            </div>
          </Card>
        </Container>
      </main>

      <PortfolioFooter />
    </PageShell>
  );
}
