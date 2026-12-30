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
      <main className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-200">
        <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-5 text-center">
          <h1 className="text-sm font-semibold text-white">Practice scenario not found</h1>
          <p className="mt-1.5 text-xs text-slate-400">
            Check the embed link or pick a scenario from the XPElevator library.
          </p>
          <a
            href="https://xpelevator.com/auth/signin"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-block rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500"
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
