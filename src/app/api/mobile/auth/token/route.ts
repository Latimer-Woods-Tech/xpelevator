/**
 * POST /api/mobile/auth/token — exchange an authenticated NextAuth session
 * cookie for a short-lived signed HS256 Bearer JWT for native mobile apps.
 */
import { NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth-api';
import { MobileJwtSecretError, mintMobileJwt } from '@/lib/mobile-jwt';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export async function POST(request: Request) {
  try {
    const { session } = await requireAuth(request);
    const { user } = session;
    const { token, expiresAt } = await mintMobileJwt({
      userId: user.id,
      email: user.email ?? null,
      name: user.name ?? null,
      dbUserId: user.dbUserId,
    });
    return NextResponse.json(
      { token, expiresAt, user: { id: user.id, email: user.email ?? null, name: user.name ?? null } },
      { headers: NO_STORE }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    }
    if (error instanceof MobileJwtSecretError) {
      console.error('[mobile/auth/token] JWT secret misconfigured:', error.message);
      return NextResponse.json({ error: 'Mobile authentication is not configured' }, { status: 500, headers: NO_STORE });
    }
    console.error('[mobile/auth/token] Failed to issue token:', error);
    return NextResponse.json({ error: 'Failed to issue mobile token' }, { status: 500, headers: NO_STORE });
  }
}
