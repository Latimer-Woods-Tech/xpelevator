import type { Metadata } from 'next';
import { EmbedPracticeWidget } from '@/components/EmbedPracticeWidget';
import { findEmbedScenario } from '@/lib/embed-token';

export const metadata: Metadata = {
  title: 'Practice Scenario — XPElevator',
  description: 'Interactive 3-turn customer practice widget powered by XPElevator.',
  robots: { index: false, follow: false },
};

export default async function EmbedScenarioPage({
  params,
}: {
  params: Promise<{ scenarioId: string }>;
}) {
  const { scenarioId } = await params;
  const matched = findEmbedScenario(scenarioId);

  if (!matched) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
        <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 text-center">
          <h1 className="text-sm font-semibold text-foreground">Practice scenario not found</h1>
          <p className="mt-1.5 text-xs text-muted">
            Check the embed link or pick a scenario from the XPElevator library.
          </p>
          <a
            href="https://xpelevator.com/auth/signin"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-block rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-brand-contrast hover:bg-brand-strong"
          >
            Go to XPElevator
          </a>
        </div>
      </main>
    );
  }

  return (
    <main>
      <EmbedPracticeWidget scenarioId={matched.id} />
    </main>
  );
}
