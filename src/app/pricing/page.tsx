import Link from 'next/link';
import { getPublicPlanCatalog, type SeatTierId, type SimulationType } from '@/lib/plans';

/**
 * Operator-facing pricing / signup surface (Phase 4, issue #16).
 *
 * Renders the founder-approved wholesale seat catalog from `src/lib/plans.ts`
 * ($9 / $19 / $39 per active seat/month, $0 founding operator platform fee,
 * monthly voice/phone minute caps). Public by design — logged-out visitors can
 * reach `/pricing`. Copy follows the org rule: the word "AI" never appears on
 * any user-facing surface.
 */
export const dynamic = 'force-static';
export const revalidate = 300;

/** Trainee-facing label for each practice modality. */
const MODALITY_LABEL: Record<SimulationType, string> = {
  CHAT: 'Text chat practice',
  VOICE: 'In-browser spoken practice',
  PHONE: 'Live phone-call practice',
};

function formatDollars(cents: number): string {
  return `$${Math.round(cents / 100)}`;
}

function formatMinuteCap(tierId: SeatTierId, monthlyMinuteCap: number | null): string {
  if (monthlyMinuteCap === null) return 'Unlimited text practice';
  if (tierId === 'voice') return `${monthlyMinuteCap} voice minutes / seat / month`;
  return `${monthlyMinuteCap} live phone minutes / seat / month`;
}

export default function PricingPage() {
  const catalog = getPublicPlanCatalog();

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 text-white">
      {/* Header bar */}
      <header className="border-b border-slate-800">
        <div className="max-w-5xl mx-auto px-6 py-3 flex items-center justify-between">
          <Link href="/" className="text-sm font-semibold">
            XP<span className="text-blue-400">Elevator</span>
          </Link>
          <div className="flex items-center gap-4">
            <Link
              href="/library"
              className="text-xs text-slate-300 hover:text-white transition-colors"
            >
              Demo library
            </Link>
            <Link
              href="/auth/signin"
              className="text-xs px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 transition-colors"
            >
              Sign in
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-16">
        {/* Hero — speaks to the operator, not the retail trainee */}
        <div className="text-center mb-12">
          <p className="text-xs uppercase tracking-widest text-blue-400 mb-3">
            For training operators
          </p>
          <h1 className="text-4xl md:text-5xl font-bold mb-4 tracking-tight">
            Wholesale seat pricing built for resellers
          </h1>
          <p className="text-lg text-slate-300 max-w-2xl mx-auto">
            Buy trainee seats at wholesale, put your own brand on the workspace,
            and keep the margin. <strong className="text-white">You set your own retail price.</strong>
          </p>
          <div className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 mt-6 px-4 py-2 rounded-2xl sm:rounded-full bg-emerald-950/60 border border-emerald-700/70 text-emerald-200 text-xs font-medium text-center leading-snug">
            <span>{formatDollars(catalog.platformFeeCents)} founding operator platform fee</span>
            <span aria-hidden="true">•</span>
            <span>Pay only for active seats</span>
          </div>
        </div>

        {/* Tier cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {catalog.tiers.map((tier, i) => {
            const featured = i === catalog.tiers.length - 1;
            return (
              <div
                key={tier.id}
                className={`flex flex-col p-8 rounded-xl border transition-all ${
                  featured
                    ? 'bg-blue-950/40 border-blue-500 shadow-lg shadow-blue-500/10'
                    : 'bg-slate-800/50 border-slate-700'
                }`}
              >
                <div className="flex items-baseline justify-between mb-1">
                  <h2 className="text-2xl font-semibold">{tier.name}</h2>
                  {featured && (
                    <span className="text-[10px] uppercase tracking-wide px-2 py-0.5 rounded-full bg-blue-600/70 text-white">
                      Full stack
                    </span>
                  )}
                </div>

                <div className="mt-3 mb-4">
                  <span className="text-4xl font-bold tracking-tight">
                    {formatDollars(tier.wholesaleCents)}
                  </span>
                  <span className="text-sm text-slate-400 ml-1.5">
                    / seat / month wholesale
                  </span>
                </div>

                <p className="text-sm text-slate-400 mb-6">{tier.description}</p>

                <ul className="space-y-2.5 mb-8">
                  {tier.modalities.map((m) => (
                    <li key={m} className="flex items-center gap-2 text-sm text-slate-200">
                      <span className="text-blue-400" aria-hidden="true">
                        ✓
                      </span>
                      {MODALITY_LABEL[m]}
                    </li>
                  ))}
                  <li className="flex items-center gap-2 text-sm text-slate-200">
                    <span className="text-blue-400" aria-hidden="true">
                      ✓
                    </span>
                    {formatMinuteCap(tier.id, tier.monthlyMinuteCap)}
                  </li>
                </ul>

                <div className="mt-auto">
                  <p className="text-xs text-slate-400 mb-4">
                    You set your own retail price
                  </p>
                  <Link
                    href="/auth/signin?intent=operator"
                    className={`block text-center text-sm font-medium px-4 py-2.5 rounded-lg transition-colors ${
                      featured
                        ? 'bg-blue-600 hover:bg-blue-500 text-white'
                        : 'bg-slate-700 hover:bg-slate-600 text-white'
                    }`}
                  >
                    Start operator workspace
                  </Link>
                </div>
              </div>
            );
          })}
        </div>

        {/* ICP wedge band */}
        <section className="mt-16 rounded-xl border border-blue-800/60 bg-blue-950/30 p-8 text-center">
          <p className="text-xs uppercase tracking-widest text-blue-400 mb-3">
            Who we built this for
          </p>
          <h2 className="text-2xl font-semibold mb-3">
            Sales floors and coaching practices
          </h2>
          <p className="text-sm text-slate-300 max-w-2xl mx-auto mb-6">
            The wholesale line is built first for enablement and L&amp;D shops
            serving <strong className="text-white">sales teams</strong> and{' '}
            <strong className="text-white">personal-development coaching practices</strong>.
            Your trainees rehearse hesitant prospects, skeptical buyers, and
            price stalls against realistic simulated customers, then get scored
            on how they led.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <Link
              href="/auth/signin"
              className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition-colors"
            >
              Sign in to get started
            </Link>
            <Link
              href="/library"
              className="px-5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-sm font-medium text-white transition-colors"
            >
              Browse demo library
            </Link>
          </div>
        </section>

        {/* Billing note */}
        <p className="text-center text-xs text-slate-400 mt-10 max-w-2xl mx-auto">
          {catalog.billing.note} All prices in {catalog.currency}. Founding
          operators pay {formatDollars(catalog.platformFeeCents)} in platform
          fees. Higher tiers include every practice mode below them —{' '}
          <Link href="/auth/signin" className="text-blue-400 hover:underline">
            sign in
          </Link>{' '}
          to launch your workspace.
        </p>
      </main>
    </div>
  );
}
