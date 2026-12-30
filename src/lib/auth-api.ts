/**
 * API Route Authentication Helpers
 *
 * Provides consistent auth enforcement across all API routes.
 * Uses the NextAuth session to verify authentication and authorization.
 *
 * Usage in route handlers:
 *   const session = await requireAuth(request);              // Any authenticated user
 *   const session = await requireAuth(request, 'ADMIN');     // Admin only
 *   const session = await requireAuth(request, 'MEMBER');    // Member or Admin
 */

import { auth } from '@/auth';
import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { getTelnyxPublicKey } from '@/lib/telnyx';
import { log, errorFields } from '@/lib/log';
import {
  extractBearerToken,
  verifyMobileJwt,
  MobileJwtSecretError,
} from '@/lib/mobile-jwt';

export type UserRole = 'ADMIN' | 'MEMBER';

export interface AuthResult {
  session: {
    user: {
      id: string;
      email?: string | null;
      name?: string | null;
      dbUserId?: string;
      role?: UserRole;
      orgId?: string | null;
    };
  };
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.name = 'AuthError';
  }
}

/**
 * Requires authentication for an API route.
 * Throws AuthError if not authenticated or insufficient permissions.
 *
 * @param _request - The incoming request (for future use with API keys)
 * @param requiredRole - Optional minimum role required ('ADMIN' or 'MEMBER')
 * @returns The authenticated session with user info
 */
export async function requireAuth(
  request?: Request,
  requiredRole?: UserRole
): Promise<AuthResult> {
  const session = await auth();

  let authUserId: string | null = session?.user?.id ?? null;
  let authEmail: string | null | undefined = session?.user?.email;
  let authName: string | null | undefined = session?.user?.name;
  let isBearerAuth = false;
  let bearerDbUserId: string | undefined;

  if (!authUserId && request) {
    const bearer = extractBearerToken(request.headers.get('authorization'));
    if (bearer) {
      let claims;
      try {
        claims = await verifyMobileJwt(bearer);
      } catch (err) {
        if (err instanceof MobileJwtSecretError) {
          throw new AuthError('Authentication required', 401);
        }
        throw err;
      }
      if (!claims) {
        throw new AuthError('Invalid or expired token', 401);
      }
      authUserId = claims.sub;
      authEmail = claims.email ?? null;
      authName = claims.name ?? null;
      bearerDbUserId = claims.dbUserId;
      isBearerAuth = true;
    }
  }

  if (!authUserId) {
    throw new AuthError('Authentication required', 401);
  }

  // Look up the actual user in the database to get role and org
  let dbUser: { id: string; email: string | null; name: string | null; role: string; orgId: string | null } | null = null;

  if (authEmail || bearerDbUserId || isBearerAuth) {
    const lookupId = bearerDbUserId ?? authUserId;
    const users = await sql`
      SELECT id, email, name, role, org_id as "orgId"
      FROM users
      WHERE (${authEmail ?? null}::text IS NOT NULL AND email = ${authEmail ?? null})
         OR id = ${lookupId}
      LIMIT 1
    `;
    if (users.length > 0) {
      const user = users[0];
      dbUser = {
        id: user.id as string,
        email: (user.email as string | null) ?? null,
        name: (user.name as string | null) ?? null,
        role: user.role as string,
        orgId: user.orgId as string | null,
      };
    } else if (isBearerAuth) {
      // Immediately revoke mobile JWTs whose underlying user account was deleted.
      throw new AuthError('Invalid or expired token', 401);
    }
  }

  const userRole = (dbUser?.role as UserRole) ?? 'MEMBER';
  const orgId = dbUser?.orgId ?? null;

  // Check role requirement
  if (requiredRole === 'ADMIN' && userRole !== 'ADMIN') {
    throw new AuthError('Admin access required', 403);
  }

  return {
    session: {
      user: {
        id: authUserId,
        email: dbUser?.email ?? authEmail,
        name: dbUser?.name ?? authName,
        dbUserId: dbUser?.id,
        role: userRole,
        orgId,
      },
    },
  };
}

/**
 * Wraps an API handler with authentication.
 * Returns a 401/403 JSON response on auth failure.
 */
export function withAuth<T>(
  handler: (request: Request, auth: AuthResult) => Promise<T>,
  requiredRole?: UserRole
) {
  return async (request: Request): Promise<T | NextResponse> => {
    try {
      const authResult = await requireAuth(request, requiredRole);
      return await handler(request, authResult);
    } catch (error) {
      if (error instanceof AuthError) {
        return NextResponse.json(
          { error: error.message },
          { status: error.status }
        );
      }
      throw error;
    }
  };
}

/**
 * Safe auth check that doesn't throw — returns null if not authenticated.
 * Useful for routes that have different behavior for authed vs anonymous users.
 */
export async function getAuthOrNull(): Promise<AuthResult | null> {
  try {
    return await requireAuth();
  } catch {
    return null;
  }
}

/**
 * Verify webhook signature from Telnyx.
 * Returns true if signature is valid or verification is disabled.
 *
 * Telnyx signs webhooks with ED25519. The signature is in the
 * `telnyx-signature-ed25519` header, and the timestamp in `telnyx-timestamp`.
 */
export async function verifyTelnyxWebhook(
  headers: Headers,
  body: string
): Promise<boolean> {
  // Resolve the signing key via the Cloudflare runtime binding (with a
  // process.env fallback for local dev) — reading it from process.env alone
  // returned undefined in the deployed Worker, which fails closed below and
  // silently rejected every Telnyx webhook (phone modality dark).
  const publicKey = getTelnyxPublicKey();

  // No public key configured: skip verification only outside production.
  // In production a missing key must reject (fail closed) — otherwise a
  // misconfigured secret silently accepts forged webhook events.
  if (!publicKey) {
    if (process.env.NODE_ENV === 'production') {
      log('error', 'telnyx.webhook_public_key_missing', { reason: 'rejecting webhook (fail closed)' });
      return false;
    }
    return true;
  }

  const signature = headers.get('telnyx-signature-ed25519');
  const timestamp = headers.get('telnyx-timestamp');

  if (!signature || !timestamp) {
    log('warn', 'telnyx.webhook_signature_headers_missing');
    return false;
  }

  // Verify timestamp is within 5 minutes to prevent replay attacks
  const timestampMs = parseInt(timestamp, 10) * 1000;
  const now = Date.now();
  if (Math.abs(now - timestampMs) > 5 * 60 * 1000) {
    log('warn', 'telnyx.webhook_timestamp_out_of_window');
    return false;
  }

  // Construct signed payload: timestamp + | + body
  const signedPayload = `${timestamp}|${body}`;

  try {
    // Use Web Crypto API for ED25519 verification (works in Edge runtime)
    // Telnyx encodes the public key and signature header in base64, not hex.
    const keyData = base64ToBytes(publicKey);
    const key = await crypto.subtle.importKey(
      'raw',
      keyData.buffer as ArrayBuffer,
      { name: 'Ed25519' },
      false,
      ['verify']
    );

    const signatureBytes = base64ToBytes(signature);
    const payloadBytes = new TextEncoder().encode(signedPayload);

    const valid = await crypto.subtle.verify(
      'Ed25519',
      key,
      signatureBytes.buffer as ArrayBuffer,
      payloadBytes
    );

    if (!valid) {
      log('warn', 'telnyx.webhook_signature_invalid');
    }

    return valid;
  } catch (error) {
    log('error', 'telnyx.webhook_signature_verify_error', { ...errorFields(error) });
    return false;
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
