import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { sql } from '@/lib/db';
import { mintMobileJwt } from '@/lib/mobile-jwt';
import { PageShell, Container } from '@/components/ui';
import { TopNav } from '@/components/ui/TopNav';
import { MobileLoginHandoff } from '@/components/MobileLoginHandoff';

export const dynamic = 'force-dynamic';

export default async function MobileLoginBridgePage({
  searchParams,
}: {
  searchParams?: Promise<{ mobile?: string }>;
}) {
  const resolvedParams = searchParams ? await searchParams : {};
  const isMobileFlow = resolvedParams?.mobile === '1';
  const session = await auth();
  if (!session?.user?.id) {
    redirect(
      isMobileFlow
        ? '/auth/signin?callbackUrl=%2Flogin%3Fmobile%3D1'
        : '/auth/signin?callbackUrl=%2Flogin'
    );
  }

  let dbUserId: string | undefined;
  if (session.user.email) {
    const rows = await sql`
      SELECT id FROM users WHERE email = ${session.user.email} LIMIT 1
    `;
    if (rows[0]?.id) dbUserId = rows[0].id as string;
  }

  const { token } = await mintMobileJwt({
    userId: session.user.id,
    email: session.user.email ?? null,
    name: session.user.name ?? null,
    dbUserId,
  });

  return (
    <PageShell>
      <TopNav user={session.user} />
      <main className="py-16">
        <Container size="md">
          <MobileLoginHandoff
            token={token}
            userEmail={session.user.email ?? null}
            autoLaunch={isMobileFlow}
          />
        </Container>
      </main>
    </PageShell>
  );
}
