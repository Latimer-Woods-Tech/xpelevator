// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { sqlMock, authMock, notFoundMock } = vi.hoisted(() => ({
  sqlMock: vi.fn(),
  authMock: vi.fn(),
  notFoundMock: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/navigation', () => ({
  notFound: notFoundMock,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/db', () => ({ sql: sqlMock, default: sqlMock }));
vi.mock('@/auth', () => ({ auth: authMock, signOut: vi.fn() }));

import SessionDetailPage from '@/app/sessions/[id]/page';

const SAMPLE_SESSION = {
  id: 'sess-tenant-a',
  userId: 'user-a',
  orgId: 'org-a',
  status: 'COMPLETED',
  type: 'VOICE',
  startedAt: new Date('2026-12-29T10:00:00Z'),
  endedAt: new Date('2026-12-29T10:05:00Z'),
  createdAt: new Date('2026-12-29T10:00:00Z'),
  scenario: { id: 'sc-1', name: 'Angry Churn', description: 'Billing escalation' },
  jobTitle: { id: 'jt-1', name: 'Phone Rep' },
  messages: [],
  scores: [],
};

describe('SessionDetailPage — cross-tenant IDOR protection (Law 1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sqlMock.mockResolvedValue([SAMPLE_SESSION]);
  });

  it('rejects unauthenticated requests with notFound()', async () => {
    authMock.mockResolvedValue(null);
    await expect(
      SessionDetailPage({ params: Promise.resolve({ id: 'sess-tenant-a' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('rejects authenticated users from another org (Tenant B) with notFound()', async () => {
    authMock.mockResolvedValue({
      user: { id: 'user-b', role: 'ADMIN', orgId: 'org-b' },
    });
    await expect(
      SessionDetailPage({ params: Promise.resolve({ id: 'sess-tenant-a' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('allows the session owner and same-org ADMIN', async () => {
    authMock.mockResolvedValue({
      user: { id: 'user-a', role: 'MEMBER', orgId: 'org-a' },
    });
    const el = await SessionDetailPage({
      params: Promise.resolve({ id: 'sess-tenant-a' }),
    });
    expect(el).toBeTruthy();

    authMock.mockResolvedValue({
      user: { id: 'admin-a', role: 'ADMIN', orgId: 'org-a' },
    });
    const adminEl = await SessionDetailPage({
      params: Promise.resolve({ id: 'sess-tenant-a' }),
    });
    expect(adminEl).toBeTruthy();
  });
});
