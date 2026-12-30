import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql } from '@/lib/db';
import {
  formatPublicCertificateView,
  isValidCertCode,
  type CertificateRow,
} from '@/lib/certificates';
import { Badge, Card, Container, PageShell, Wordmark } from '@/components/ui';
import { PortfolioFooter } from '@/components/ui/PortfolioFooter';

export const dynamic = 'force-dynamic';

function formatIssuedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(date);
}

export default async function VerifyCertificatePage({
  params,
}: {
  params: Promise<{ certCode: string }>;
}) {
  const { certCode } = await params;

  if (typeof certCode !== 'string' || !isValidCertCode(certCode)) {
    notFound();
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
    notFound();
  }

  const cert = formatPublicCertificateView(rows[0]);
  const isCustomOrgBrand =
    Boolean(cert.orgDisplayName) &&
    cert.orgDisplayName.trim().toLowerCase() !== 'xpelevator';
  const verifierLabel = isCustomOrgBrand ? cert.orgDisplayName : 'XPElevator';

  return (
    <PageShell>
      <header className="border-b border-surface-border">
        <Container className="flex items-center justify-between py-4">
          {isCustomOrgBrand ? (
            <span className="text-sm font-semibold text-foreground">
              {cert.orgDisplayName}
            </span>
          ) : (
            <Link href="/" className="text-sm">
              <Wordmark />
            </Link>
          )}
          <span className="text-xs text-slate-400">Readiness Verification</span>
        </Container>
      </header>

      <main className="py-16">
        <Container>
          <Card className="mx-auto max-w-2xl p-8 md:p-10">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-border pb-6">
              <div>
                <p className="text-xs uppercase tracking-widest text-brand-soft">
                  Transfer-Tested Credential
                </p>
                <h1 className="mt-2 text-2xl font-bold tracking-tight md:text-3xl">
                  {cert.holderName}
                </h1>
              </div>
              <Badge tone="success" className="px-3 py-1 text-xs uppercase tracking-wide">
                Certified Ready
              </Badge>
            </div>

            <dl className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2">
              <div>
                <dt className="text-xs uppercase tracking-wider text-slate-400">
                  Issuing Organization
                </dt>
                <dd className="mt-1 text-base font-medium text-foreground">
                  {cert.orgDisplayName}
                </dd>
              </div>

              <div>
                <dt className="text-xs uppercase tracking-wider text-slate-400">
                  Track
                </dt>
                <dd className="mt-1 text-base font-medium text-foreground">
                  {cert.trackName}
                </dd>
              </div>

              <div>
                <dt className="text-xs uppercase tracking-wider text-slate-400">
                  Verified Score
                </dt>
                <dd className="mt-1 text-2xl font-bold text-emerald-300">
                  {cert.avgScore.toFixed(1)}
                  <span className="text-sm font-normal text-slate-400"> / 10</span>
                </dd>
              </div>

              <div>
                <dt className="text-xs uppercase tracking-wider text-slate-400">
                  Issued On
                </dt>
                <dd className="mt-1 text-base font-medium text-foreground">
                  {formatIssuedDate(cert.issuedAt)}
                </dd>
              </div>
            </dl>

            <div className="mt-8 rounded-lg border border-surface-border bg-slate-900/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-400">Certificate Code</span>
                <code className="font-mono font-semibold text-brand-soft">
                  {cert.certCode}
                </code>
              </div>
              <p className="mt-2 text-xs text-slate-400">
                Verified by {verifierLabel}. Earned by passing at least 2 distinct live
                practice scenarios at 8.0/10 or higher.
              </p>
            </div>
          </Card>
        </Container>
      </main>

      {!isCustomOrgBrand && <PortfolioFooter currentId="xpelevator" />}
    </PageShell>
  );
}
