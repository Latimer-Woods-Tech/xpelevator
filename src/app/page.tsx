import type { ComponentType } from 'react';
import { auth, signOut } from '@/auth';
import { PageShell, Container, Card } from '@/components/ui';
import { TopNav } from '@/components/ui/TopNav';
import { PortfolioFooter } from '@/components/ui/PortfolioFooter';
import {
  TargetIcon,
  BarChartIcon,
  SettingsIcon,
  TrendingUpIcon,
  BuildingIcon,
} from '@/components/ui/icons';
import { SandboxChallenge } from '@/components/SandboxChallenge';
import { getPublicSandboxScenarios } from '@/lib/sandbox';

const VERTICAL_TRACKS = [
  {
    href: '/practitioner',
    badge: 'Featured Track',
    title: 'Practitioner Practice Studio ⭐',
    body: 'Rehearse skeptical first sessions, hard boundaries, and renewal conversations before real clients sit across from you.',
    cta: 'Explore Practitioner Studio →',
    featured: true,
  },
  {
    href: '/sales',
    badge: 'Enablement & L&D',
    title: 'Sales Trainers & Consultancies',
    body: 'Put reps through price shock, CFO pushback, and executive discovery on live phone or chat — branded under your firm.',
    cta: 'Explore Sales Track →',
    featured: false,
  },
  {
    href: '/cx',
    badge: 'Service & Retention',
    title: 'Contact Center & Front-Desk CX',
    body: 'Drill angry churn saves, escalation calls, and high-stakes front-desk moments with consistent 10-point scorecards.',
    cta: 'Explore CX Track →',
    featured: false,
  },
];

const WORKSPACE_LINKS: Array<{
  href: string;
  Icon: ComponentType<{ className?: string }>;
  title: string;
}> = [
  { href: '/simulate', Icon: TargetIcon, title: 'Start Simulation' },
  { href: '/sessions', Icon: BarChartIcon, title: 'View Sessions' },
  { href: '/admin', Icon: SettingsIcon, title: 'Admin Panel' },
  { href: '/analytics', Icon: TrendingUpIcon, title: 'Analytics' },
  { href: '/operator', Icon: BuildingIcon, title: 'Operator Workspace' },
];

export default async function Home() {
  const session = await auth();
  const user = session?.user;
  const scenarios = getPublicSandboxScenarios();

  async function handleSignOut() {
    'use server';
    await signOut({ redirectTo: '/auth/signin' });
  }

  return (
    <PageShell>
      <TopNav user={user} signOutAction={user ? handleSignOut : undefined} />

      <main>
        <Container className="py-12 sm:py-16">
          {/* Above the fold: crisp stage-first hero + live 60-second sandbox */}
          <header className="mx-auto mb-10 max-w-3xl text-center">
            <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl">
              Practice the hard call before it costs you the customer.
            </h1>
            <p className="mx-auto mt-4 max-w-2xl text-lg text-slate-300 sm:text-xl">
              Real phone calls, browser voice, and chat with tough simulated customers — scored
              honestly out of 10, under your own brand.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <a
                href="/auth/signin?intent=operator"
                className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500"
              >
                Start Free as a Founding Operator
              </a>
              <a
                href="/pricing"
                className="rounded-xl border border-slate-700 bg-slate-900/70 px-5 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
              >
                See Wholesale Pricing
              </a>
            </div>
          </header>

          {/* Interactive Zero-Login 60-Second Sandbox */}
          <SandboxChallenge scenarios={scenarios} />

          {/* Below the fold: 3 vertical tracks */}
          <section className="mt-16" aria-label="Built for three high-stakes tracks">
            <div className="mb-8 text-center">
              <p className="text-xs font-semibold uppercase tracking-widest text-blue-400">
                Choose Your Stage
              </p>
              <h2 className="mt-2 text-2xl font-bold text-white sm:text-3xl">
                Built for operators who own the room
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              {VERTICAL_TRACKS.map((track) => (
                <a key={track.href} href={track.href} className="group block">
                  <Card
                    interactive
                    className={`flex h-full flex-col justify-between p-7 ${
                      track.featured ? 'border-blue-500/60 bg-blue-950/20' : ''
                    }`}
                  >
                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-blue-400">
                        {track.badge}
                      </p>
                      <h3 className="mb-2 text-xl font-semibold text-white transition-colors group-hover:text-brand-soft">
                        {track.title}
                      </h3>
                      <p className="text-sm leading-relaxed text-slate-300">{track.body}</p>
                    </div>
                    <p className="mt-5 text-sm font-semibold text-blue-400 group-hover:underline">
                      {track.cta}
                    </p>
                  </Card>
                </a>
              ))}
            </div>
          </section>

          {/* Wholesale pricing strip */}
          <section
            aria-label="Wholesale operator pricing"
            className="mt-14 rounded-2xl border border-blue-800/60 bg-blue-950/30 p-7 sm:p-8"
          >
            <div className="flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-blue-400">
                  Wholesale Seat Plans · Keep Your Own Retail Margin
                </p>
                <h2 className="mt-1 text-2xl font-bold text-white">
                  $9 / $19 / $39 per seat/mo · $0 founding operator fee
                </h2>
                <p className="mt-2 max-w-2xl text-sm text-slate-300">
                  Buy seats wholesale, put your own logo and domain on the front door, and bill
                  your clients whatever your coaching or training program commands.
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-3">
                <a
                  href="/pricing"
                  className="rounded-xl border border-blue-500/60 bg-slate-900/70 px-4 py-2.5 text-sm font-semibold text-white transition hover:border-blue-400"
                >
                  Compare Plans
                </a>
                <a
                  href="/auth/signin?intent=operator"
                  className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500"
                >
                  Claim Operator Seat →
                </a>
              </div>
            </div>
          </section>

          {/* Compact workspace quick-links when signed in */}
          {user && (
            <section
              aria-label="Your workspace shortcuts"
              className="mt-12 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-slate-400">
                Your Workspace
              </p>
              <div className="flex flex-wrap gap-2.5">
                {WORKSPACE_LINKS.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/80 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-blue-500 hover:text-white"
                  >
                    <item.Icon className="h-4 w-4 text-brand-soft" />
                    {item.title}
                  </a>
                ))}
              </div>
            </section>
          )}
        </Container>
      </main>

      <PortfolioFooter />
    </PageShell>
  );
}
