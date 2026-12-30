import { NextResponse } from 'next/server';
import { createMagicLinkToken } from '@/lib/magic-link';
import { enforceRateLimit } from '@/lib/rate-limit';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/auth/magic-link
 *
 * Accepts `{ email, intent? }`, signs a 15-minute HMAC token with AUTH_SECRET,
 * and delivers a sign-in link via Resend when RESEND_API_KEY is configured.
 *
 * Security invariants:
 * - Rate-limited per IP (`magic-link` bucket).
 * - Never reveals whether an email already exists.
 * - Never returns the token or sign-in URL in production.
 */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, 'magic-link');
  if (limited) return limited;

  let body: { email?: unknown; intent?: unknown };
  try {
    body = (await request.json()) as { email?: unknown; intent?: unknown };
  } catch {
    return NextResponse.json(
      { error: 'Please send a valid JSON request.' },
      { status: 400 }
    );
  }

  const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!rawEmail || rawEmail.length > 254 || !EMAIL_REGEX.test(rawEmail)) {
    return NextResponse.json(
      { error: 'Please enter a valid email address.' },
      { status: 400 }
    );
  }

  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    console.error('[auth/magic-link] AUTH_SECRET is not configured');
    return NextResponse.json(
      { error: 'Email sign-in is not available right now.' },
      { status: 500 }
    );
  }

  const intent =
    typeof body.intent === 'string' && body.intent.trim().toLowerCase() === 'operator'
      ? 'operator'
      : undefined;

  const token = await createMagicLinkToken(rawEmail, secret);
  const origin = new URL(request.url).origin;
  const params = new URLSearchParams({
    email: rawEmail,
    token,
  });
  if (intent) params.set('intent', intent);
  const signInUrl = `${origin}/auth/signin?${params.toString()}`;

  const resendApiKey = process.env.RESEND_API_KEY;
  if (resendApiKey) {
    const fromAddress =
      process.env.MAGIC_LINK_FROM_EMAIL || 'XPElevator <signin@xpelevator.com>';
    try {
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [rawEmail],
          subject: 'Your sign-in link for XPElevator',
          text: [
            'Use the link below to sign in to XPElevator.',
            'This link expires in 15 minutes.',
            '',
            signInUrl,
            '',
            'If you did not request this email, you can safely ignore it.',
          ].join('\n'),
          html: `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #0f172a;">
              <h1 style="font-size: 20px; margin-bottom: 12px;">Sign in to XPElevator</h1>
              <p style="font-size: 15px; line-height: 1.5; color: #334155;">
                Click the button below to sign in. This link works for 15 minutes.
              </p>
              <p style="margin: 24px 0;">
                <a href="${signInUrl}" style="display: inline-block; padding: 12px 20px; background: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600;">
                  Sign in now
                </a>
              </p>
              <p style="font-size: 13px; color: #64748b;">
                If you did not ask for this link, you can ignore this email.
              </p>
            </div>
          `,
        }),
      });

      if (!resendRes.ok) {
        const errText = await resendRes.text().catch(() => '');
        console.error('[auth/magic-link] Resend error:', resendRes.status, errText);
        return NextResponse.json(
          { error: 'We could not send your sign-in email right now. Please try again.' },
          { status: 502 }
        );
      }
    } catch (err) {
      console.error('[auth/magic-link] Resend request failed:', err);
      return NextResponse.json(
        { error: 'We could not send your sign-in email right now. Please try again.' },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true });
  }

  // Non-production dev fallback: return preview URL when Resend is not configured.
  if (process.env.NODE_ENV !== 'production') {
    return NextResponse.json({ ok: true, devPreviewUrl: signInUrl });
  }

  // Production without RESEND_API_KEY: never leak the token or URL.
  console.warn('[auth/magic-link] RESEND_API_KEY is not configured in production');
  return NextResponse.json({ ok: true });
}
