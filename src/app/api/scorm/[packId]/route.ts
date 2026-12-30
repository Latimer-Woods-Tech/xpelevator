import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { getPublicPackCatalog } from '@/lib/scenario-packs';
import {
  buildScorm12ManifestXml,
  buildScorm12LauncherHtml,
} from '@/lib/scorm';

const CANONICAL_LAUNCH_BASE_URL = 'https://xpelevator.com';

/**
 * GET /api/scorm/[packId]
 * Admin-authenticated SCORM 1.2 export for a public scenario pack. Returns raw
 * `imsmanifest.xml` when `?format=xml`, otherwise JSON containing both
 * `manifestXml` and `launcherHtml`.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ packId: string }> },
) {
  try {
    await requireAuth(request, 'ADMIN');
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const { packId } = await context.params;
  const catalog = getPublicPackCatalog();
  const pack = catalog.packs.find((p) => p.id === packId);

  if (!pack) {
    return NextResponse.json(
      { error: 'Scenario pack not found' },
      { status: 404 },
    );
  }

  const manifestXml = buildScorm12ManifestXml(pack, CANONICAL_LAUNCH_BASE_URL);
  const format = request.nextUrl.searchParams.get('format');

  if (format === 'xml') {
    return new NextResponse(manifestXml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  const launcherHtml = buildScorm12LauncherHtml(pack, CANONICAL_LAUNCH_BASE_URL);

  return NextResponse.json(
    {
      packId: pack.id,
      scormVersion: '1.2',
      manifestXml,
      launcherHtml,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
