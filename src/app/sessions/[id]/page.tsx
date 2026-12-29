import { notFound } from 'next/navigation';
import Link from 'next/link';
import { sql } from '@/lib/db';
import { auth, signOut } from '@/auth';
import { PageShell, Container, Badge, ButtonLink } from '@/components/ui';
import { TopNav } from '@/components/ui/TopNav';
import { GameTapeReview } from '@/components/GameTapeReview';
import { scoreTextClass, scoreBarClass } from '@/lib/score-color';
import { canAccessSession } from '@/lib/session-access';


interface Props {
  params: Promise<{ id: string }>;
}

export default async function SessionDetailPage({ params }: Props) {
  const { id } = await params;

  const sessionResult = await sql`
    SELECT 
      ss.id,
      ss.user_id as "userId",
      ss.org_id as "orgId",
      ss.status,
      ss.type,
      ss.started_at as "startedAt",
      ss.ended_at as "endedAt",
      ss.created_at as "createdAt",
      json_build_object(
        'id', s.id,
        'name', s.name,
        'description', s.description
      ) as scenario,
      json_build_object(
        'id', jt.id,
        'name', jt.name
      ) as "jobTitle",
      COALESCE(
        json_agg(
          DISTINCT jsonb_build_object(
            'id', m.id,
            'role', m.role,
            'content', m.content,
            'timestamp', m.timestamp
          ) ORDER BY jsonb_build_object(
            'id', m.id,
            'role', m.role,
            'content', m.content,
            'timestamp', m.timestamp
          )
        ) FILTER (WHERE m.id IS NOT NULL),
        '[]'
      ) as messages,
      COALESCE(
        (
          SELECT json_agg(
            json_build_object(
              'id', sc.id,
              'score', sc.score,
              'feedback', sc.feedback,
              'criteria', json_build_object(
                'name', c.name,
                'weight', c.weight
              )
            )
          )
          FROM scores sc
          LEFT JOIN criteria c ON c.id = sc.criteria_id
          WHERE sc.session_id = ss.id
        ),
        '[]'
      ) as scores
    FROM simulation_sessions ss
    LEFT JOIN scenarios s ON s.id = ss.scenario_id
    LEFT JOIN job_titles jt ON jt.id = ss.job_title_id
    LEFT JOIN chat_messages m ON m.session_id = ss.id
    WHERE ss.id = ${id}
    GROUP BY ss.id, s.id, jt.id
  `;

  if (sessionResult.length === 0) notFound();

  const session: any = sessionResult[0];

  const authSession = await auth();
  const viewer = authSession?.user as
    | { id?: string; role?: string; orgId?: string | null }
    | undefined;
  const isPlatformAdmin = viewer?.role === 'PLATFORM_ADMIN';
  if (
    !viewer?.id ||
    (!isPlatformAdmin &&
      !canAccessSession(
        { userId: session.userId, orgId: session.orgId },
        {
          id: viewer.id,
          role: viewer.role === 'ADMIN' ? 'ADMIN' : 'MEMBER',
          orgId: viewer.orgId ?? null,
        }
      ))
  ) {
    notFound();
  }
  const canSeeRawUserId = isPlatformAdmin || viewer.role === 'ADMIN';

  const totalScore = (() => {
    const scores: Array<{ score: number; criteria: { weight: number } }> = session.scores;
    if (scores.length === 0) return null;
    const weightedSum = scores.reduce((sum, s) => sum + s.score * (s.criteria?.weight ?? 1), 0);
    const totalWeight = scores.reduce((sum, s) => sum + (s.criteria?.weight ?? 1), 0);
    return Math.round(weightedSum / totalWeight);
  })();

  // Scores are on a 1–10 scale — shared scale (score-color.ts), was a local
  // 3-tier copy that disagreed with the other pages' thresholds.
  const scoreColor = scoreTextClass;
  const barColor = scoreBarClass;

  const statusTone = (status: string): 'success' | 'warning' | 'neutral' => {
    if (status === 'COMPLETED') return 'success';
    if (status === 'IN_PROGRESS') return 'warning';
    return 'neutral';
  };

  const formatTime = (d: Date) =>
    new Date(d).toLocaleString(undefined, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    });

  async function handleSignOut() {
    'use server';
    await signOut({ redirectTo: '/auth/signin' });
  }

  return (
    <PageShell>
      <TopNav user={authSession?.user} signOutAction={authSession?.user ? handleSignOut : undefined} />
      <main>
      <Container className="py-12">
        <Link href="/sessions" className="text-brand-soft hover:text-brand text-sm mb-8 inline-block">
          &larr; Back to Sessions
        </Link>

        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-2 flex-wrap">
            <h1 className="text-2xl font-bold">{session.scenario.name}</h1>
            <Badge tone={statusTone(session.status)}>{session.status.replace('_', ' ')}</Badge>
          </div>
          <div className="text-slate-400 text-sm">
            {session.jobTitle.name} &middot; {formatTime(session.createdAt)}
            {canSeeRawUserId && session.userId && <span> &middot; {session.userId}</span>}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Game Tape + Transcript */}
          <div className="lg:col-span-2">
            <GameTapeReview sessionId={session.id} messages={session.messages} />
            <h2 className="text-lg font-semibold mb-4">Transcript</h2>
            {session.messages.length === 0 ? (
              <p className="text-slate-400 text-sm">No messages recorded.</p>
            ) : (
              <div className="space-y-3">
                {session.messages.map((msg: { id: string; role: string; content: string; timestamp: Date }) => (
                  <div
                    key={msg.id}
                    className={`flex gap-3 ${msg.role === 'USER' ? 'flex-row-reverse' : ''}`}
                  >
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 mt-1 ${
                      msg.role === 'USER' ? 'bg-blue-600' : 'bg-slate-700'
                    }`}>
                      {msg.role === 'USER' ? 'You' : 'C'}
                    </div>
                    <div className={`max-w-[80%] rounded-2xl px-4 py-3 text-sm ${
                      msg.role === 'USER'
                        ? 'bg-blue-600 text-white rounded-tr-sm'
                        : 'bg-slate-800 text-slate-200 rounded-tl-sm'
                    }`}>
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                      <p className={`text-xs mt-1 opacity-50 ${msg.role === 'USER' ? 'text-right' : ''}`}>
                        {formatTime(msg.timestamp)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Score breakdown */}
          <div>
            <h2 className="text-lg font-semibold mb-4">Score</h2>
            {totalScore === null ? (
              <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-6 text-center">
                <p className="text-slate-400 text-sm">
                  {session.status === 'IN_PROGRESS'
                    ? 'Complete the session to see scores.'
                    : 'No scores available.'}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-6 text-center">
                  <div className={`text-5xl font-bold mb-1 ${scoreColor(totalScore)}`}>
                    {totalScore}
                  </div>
                  <div className="text-slate-400 text-sm">Overall Score</div>
                </div>

                <div className="space-y-3">
                  {session.scores.map((s: { id: string; score: number; feedback: string | null; criteria: { name: string } }) => (
                    <div key={s.id} className="bg-slate-800/50 border border-slate-700 rounded-xl p-4">
                      <div className="flex justify-between items-start mb-2">
                        <span className="text-sm font-medium">{s.criteria.name}</span>
                        <span className={`text-sm font-bold ${scoreColor(s.score)}`}>{s.score}</span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden mb-2">
                        <div
                          className={`h-full rounded-full transition-all ${barColor(s.score)}`}
                          style={{ width: `${s.score * 10}%` }}
                        />
                      </div>
                      {s.feedback && (
                        <p className="text-xs text-slate-400 leading-relaxed">{s.feedback}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {session.status === 'IN_PROGRESS' && (
              <ButtonLink href={`/simulate/${session.id}`} className="mt-4 w-full">
                Resume Session →
              </ButtonLink>
            )}
          </div>
        </div>
      </Container>
      </main>
    </PageShell>
  );
}
