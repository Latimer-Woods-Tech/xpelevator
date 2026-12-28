import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { enforceRateLimit } from '@/lib/rate-limit';
import {
  formatPublicCertificateView,
  isValidCertCode,
  type CertificateRow,
} from '@/lib/certificates';
import { errorFields, log, requestIdFrom } from '@/lib/log';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ certCode: string }> }
) {
  try {
    const limited = await enforceRateLimit(request, 'cert-verify', {
      limit: 60,
      windowMs: 60_000,
    });
    if (limited) return limited;

    const { certCode } = await params;

    if (typeof certCode !== 'string' || !isValidCertCode(certCode)) {
      return NextResponse.json({ error: 'Certificate not found' }, { status: 404 });
    }

    const rows = (await sql`
      SELECT
        cert_code        AS "certCode",
        holder_name      AS "holderName",
        org_display_name AS "orgDisplayName",
        track_name       AS "trackName",
        avg_score        AS "avgScore",
        issued_at        AS "issuedAt"
      FROM readiness_certificates
      WHERE cert_code = ${certCode}
      LIMIT 1
    `) as CertificateRow[];

    if (rows.length === 0) {
      return NextResponse.json({ error: 'Certificate not found' }, { status: 404 });
    }

    return NextResponse.json(formatPublicCertificateView(rows[0]), {
      headers: { 'Cache-Control': 'public, max-age=300' },
    });
  } catch (error) {
    const requestId = requestIdFrom(request.headers);
    log('error', 'certificates.verify_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to verify certificate' }, { status: 500 });
  }
}
