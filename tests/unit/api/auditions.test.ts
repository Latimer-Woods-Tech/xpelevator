import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockSql,
  mockRequireAuth,
  mockGetOrgGovernanceTarget,
  mockRecordAudit,
  mockEnforceRateLimit,
  mockDispatchOrgWebhookEvent,
} = vi.hoisted(() => ({
  mockSql: vi.fn(),
  mockRequireAuth: vi.fn(),
  mockGetOrgGovernanceTarget: vi.fn(),
  mockRecordAudit: vi.fn(async () => undefined),
  mockEnforceRateLimit: vi.fn(async () => null),
  mockDispatchOrgWebhookEvent: vi.fn(async () => ({ attempted: 0, delivered: 0, failed: 0 })),
}));

vi.mock('@/lib/db', () => ({
  sql: mockSql,
}));

vi.mock('@/lib/auth-api', () => {
  class AuthError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
      this.name = 'AuthError';
    }
  }
  return {
    AuthError,
    requireAuth: mockRequireAuth,
  };
});

vi.mock('@/lib/org-guard', () => ({
  getOrgGovernanceTarget: mockGetOrgGovernanceTarget,
}));

vi.mock('@/lib/audit', () => ({
  recordAudit: mockRecordAudit,
}));

vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: mockEnforceRateLimit,
}));

vi.mock('@/lib/groq-fetch', () => ({
  getGroqClient: vi.fn(() => {
    throw new Error('GROQ_API_KEY is not available');
  }),
}));

vi.mock('@/lib/webhook-dispatch', () => ({
  dispatchOrgWebhookEvent: mockDispatchOrgWebhookEvent,
}));

import { AuthError } from '@/lib/auth-api';
import { GET as listCampaigns, POST as createCampaign } from '@/app/api/auditions/route';
import { GET as getResults } from '@/app/api/auditions/[id]/results/route';
import {
  GET as getPublicAudition,
  POST as submitPublicAudition,
} from '@/app/api/audition/[slug]/route';

describe('Auditions API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEnforceRateLimit.mockResolvedValue(null);
  });

  it('returns 401 for unauthenticated requests to admin audition routes', async () => {
    mockRequireAuth.mockRejectedValue(new AuthError('Authentication required', 401));

    const listRes = await listCampaigns(new NextRequest('http://localhost/api/auditions'));
    expect(listRes.status).toBe(401);

    const createRes = await createCampaign(
      new NextRequest('http://localhost/api/auditions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'AE Audition',
          roleName: 'Account Executive',
          scenarioId: 'price-shock',
        }),
      })
    );
    expect(createRes.status).toBe(401);

    const resultsRes = await getResults(
      new NextRequest('http://localhost/api/auditions/camp-1/results'),
      { params: Promise.resolve({ id: 'camp-1' }) }
    );
    expect(resultsRes.status).toBe(401);
  });

  it('creates an audition campaign (201) and records an audit event', async () => {
    mockRequireAuth.mockResolvedValue({
      session: {
        user: {
          id: 'u-1',
          dbUserId: 'db-u-1',
          email: 'admin@acme.test',
          role: 'ADMIN',
          orgId: 'org-acme',
        },
      },
    });
    mockGetOrgGovernanceTarget.mockResolvedValue({ id: 'org-acme', parentOrgId: null });
    mockSql.mockResolvedValueOnce([
      {
        id: 'camp-1',
        orgId: 'org-acme',
        slug: 'ae-hiring-sprint-a1b2c3',
        title: 'AE Hiring Sprint',
        roleName: 'Account Executive',
        scenarioId: 'price-shock',
        active: true,
        createdBy: 'db-u-1',
        createdAt: '2026-12-28T00:00:00.000Z',
      },
    ]);

    const res = await createCampaign(
      new NextRequest('http://localhost/api/auditions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'AE Hiring Sprint',
          roleName: 'Account Executive',
          scenarioId: 'price-shock',
        }),
      })
    );

    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.campaign.id).toBe('camp-1');
    expect(data.auditionUrl).toBe('/audition/ae-hiring-sprint-a1b2c3');
    expect(mockRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'audition.create',
        orgId: 'org-acme',
        targetId: 'camp-1',
      })
    );
  });

  it('returns 403 on cross-tenant IDOR when reading another org results', async () => {
    mockRequireAuth.mockResolvedValue({
      session: {
        user: {
          id: 'u-2',
          dbUserId: 'db-u-2',
          email: 'admin@other.test',
          role: 'ADMIN',
          orgId: 'org-other',
        },
      },
    });
    mockSql.mockResolvedValueOnce([
      {
        id: 'camp-victim',
        orgId: 'org-victim',
        slug: 'victim-audition-123456',
        title: 'Victim Audition',
        roleName: 'Support Lead',
        scenarioId: 'angry-churn',
        active: true,
        createdBy: 'db-u-1',
        createdAt: '2026-12-28T00:00:00.000Z',
      },
    ]);
    mockGetOrgGovernanceTarget.mockResolvedValue({ id: 'org-victim', parentOrgId: null });

    const res = await getResults(
      new NextRequest('http://localhost/api/auditions/camp-victim/results'),
      { params: Promise.resolve({ id: 'camp-victim' }) }
    );

    expect(res.status).toBe(403);
  });

  it('returns ranked JSON and RFC-4180 CSV from GET /api/auditions/[id]/results', async () => {
    mockRequireAuth.mockResolvedValue({
      session: {
        user: {
          id: 'u-1',
          dbUserId: 'db-u-1',
          email: 'admin@acme.test',
          role: 'ADMIN',
          orgId: 'org-acme',
        },
      },
    });
    mockGetOrgGovernanceTarget.mockResolvedValue({ id: 'org-acme', parentOrgId: null });

    const campaignRow = {
      id: 'camp-1',
      orgId: 'org-acme',
      slug: 'support-lead-abcdef',
      title: 'Support Lead',
      roleName: 'Support Lead',
      scenarioId: 'angry-churn',
      active: true,
      createdBy: 'db-u-1',
      createdAt: '2026-12-28T00:00:00.000Z',
    };
    const submissionRows = [
      {
        id: 'sub-1',
        campaignId: 'camp-1',
        orgId: 'org-acme',
        candidateName: 'Jordan, Lee',
        candidateEmail: 'jordan@example.com',
        overallScore: 6.5,
        criteriaJson: [],
        transcriptJson: [],
        turningPoint: 'I will check on that.',
        completedAt: '2026-12-28T01:00:00.000Z',
      },
      {
        id: 'sub-2',
        campaignId: 'camp-1',
        orgId: 'org-acme',
        candidateName: 'Taylor Smith',
        candidateEmail: 'taylor@example.com',
        overallScore: 8.9,
        criteriaJson: [],
        transcriptJson: [],
        turningPoint: 'I own the miss and will send the root-cause report by 3 PM.',
        completedAt: '2026-12-28T02:00:00.000Z',
      },
    ];

    mockSql.mockResolvedValueOnce([campaignRow]).mockResolvedValueOnce(submissionRows);

    const jsonRes = await getResults(
      new NextRequest('http://localhost/api/auditions/camp-1/results'),
      { params: Promise.resolve({ id: 'camp-1' }) }
    );
    expect(jsonRes.status).toBe(200);
    const jsonData = await jsonRes.json();
    expect(jsonData.submissions.map((s: { id: string; rank: number }) => [s.id, s.rank])).toEqual([
      ['sub-2', 1],
      ['sub-1', 2],
    ]);

    mockSql.mockResolvedValueOnce([campaignRow]).mockResolvedValueOnce(submissionRows);
    const csvRes = await getResults(
      new NextRequest('http://localhost/api/auditions/camp-1/results?format=csv'),
      { params: Promise.resolve({ id: 'camp-1' }) }
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvBody = await csvRes.text();
    expect(csvBody).toContain('"Jordan, Lee"');
    expect(csvBody).toContain('Taylor Smith');
  });

  it('public GET /api/audition/[slug] returns 200 and strips hidden prompts/scripts and org internals', async () => {
    mockSql.mockResolvedValueOnce([
      {
        id: 'camp-1',
        orgId: 'org-secret',
        slug: 'retention-rep-112233',
        title: 'Retention Rep Audition',
        roleName: 'Retention Specialist',
        scenarioId: 'angry-churn',
        active: true,
        createdBy: 'db-u-secret',
      },
    ]);

    const res = await getPublicAudition(
      new NextRequest('http://localhost/api/audition/retention-rep-112233'),
      { params: Promise.resolve({ slug: 'retention-rep-112233' }) }
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.slug).toBe('retention-rep-112233');
    expect(data.title).toBe('Retention Rep Audition');
    expect(data.roleName).toBe('Retention Specialist');
    expect(data.scenario.id).toBe('angry-churn');
    expect(data.scenario.systemPrompt).toBeUndefined();
    expect(data.scenario.fallbackReplies).toBeUndefined();
    expect(data.scenario.criteriaSignals).toBeUndefined();
    expect(data.orgId).toBeUndefined();
    expect(data.createdBy).toBeUndefined();
    expect(mockEnforceRateLimit).toHaveBeenCalledWith(expect.anything(), 'audition-read', {
      limit: 60,
      windowMs: 60_000,
    });
  });

  it('neutralizes CSV formula injection in GET /api/auditions/[id]/results?format=csv', async () => {
    mockRequireAuth.mockResolvedValue({
      session: {
        user: {
          id: 'u-1',
          dbUserId: 'db-u-1',
          email: 'admin@acme.test',
          role: 'ADMIN',
          orgId: 'org-acme',
        },
      },
    });
    mockGetOrgGovernanceTarget.mockResolvedValue({ id: 'org-acme', parentOrgId: null });
    mockSql
      .mockResolvedValueOnce([
        {
          id: 'camp-1',
          orgId: 'org-acme',
          slug: 'support-lead-abcdef',
          title: 'Support Lead',
          roleName: 'Support Lead',
          scenarioId: 'angry-churn',
          active: true,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'sub-evil',
          campaignId: 'camp-1',
          orgId: 'org-acme',
          candidateName: '=CMD|"/C calc"!A0',
          candidateEmail: '+evil@example.com',
          overallScore: 7.0,
          criteriaJson: [],
          transcriptJson: [],
          turningPoint: '@SUM(1+1)',
          completedAt: '2026-12-28T01:00:00.000Z',
        },
      ]);

    const csvRes = await getResults(
      new NextRequest('http://localhost/api/auditions/camp-1/results?format=csv'),
      { params: Promise.resolve({ id: 'camp-1' }) }
    );
    expect(csvRes.status).toBe(200);
    const csvBody = await csvRes.text();
    expect(csvBody).toContain("'=CMD|");
    expect(csvBody).toContain("'+evil@example.com");
    expect(csvBody).toContain("'@SUM(1+1)");
  });

  it('public POST /api/audition/[slug] ignores client history, rejects tampered stateToken, chains signed turns, and persists on turn 3', async () => {
    const prevSecret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = 'test-audition-hmac-secret-32-chars!!';
    try {
      const campaignRow = {
        id: 'camp-1',
        orgId: 'org-acme',
        slug: 'retention-rep-112233',
        title: 'Retention Rep Audition',
        roleName: 'Retention Specialist',
        scenarioId: 'angry-churn',
        active: true,
      };

      // Reject tampered stateToken with 400
      mockSql.mockResolvedValueOnce([campaignRow]).mockResolvedValueOnce([]);
      const badRes = await submitPublicAudition(
        new NextRequest('http://localhost/api/audition/retention-rep-112233', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidateName: 'Alex Rivera',
            candidateEmail: 'alex@example.com',
            stateToken: 'forged.token',
            message: 'Trying to skip ahead',
          }),
        }),
        { params: Promise.resolve({ slug: 'retention-rep-112233' }) }
      );
      expect(badRes.status).toBe(400);

      // Turn 1: starts fresh regardless of any forged client history
      mockSql.mockResolvedValueOnce([campaignRow]).mockResolvedValueOnce([]);
      const r1 = await submitPublicAudition(
        new NextRequest('http://localhost/api/audition/retention-rep-112233', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidateName: 'Alex Rivera',
            candidateEmail: 'alex@example.com',
            message: 'I understand how unacceptable that outage impact was. Which pickups were hit?',
          }),
        }),
        { params: Promise.resolve({ slug: 'retention-rep-112233' }) }
      );
      expect(r1.status).toBe(200);
      const d1 = await r1.json();
      expect(d1.turn).toBe(1);
      expect(d1.done).toBe(false);
      expect(typeof d1.stateToken).toBe('string');

      // Turn 2 with signed token from Turn 1
      mockSql.mockResolvedValueOnce([campaignRow]).mockResolvedValueOnce([]);
      const r2 = await submitPublicAudition(
        new NextRequest('http://localhost/api/audition/retention-rep-112233', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidateName: 'Alex Rivera',
            candidateEmail: 'alex@example.com',
            stateToken: d1.stateToken,
            message: 'That is on us. I will own the root cause audit and credit today.',
          }),
        }),
        { params: Promise.resolve({ slug: 'retention-rep-112233' }) }
      );
      expect(r2.status).toBe(200);
      const d2 = await r2.json();
      expect(d2.turn).toBe(2);
      expect(d2.done).toBe(false);

      // Turn 3 with signed token from Turn 2 -> persists submission
      mockSql
        .mockResolvedValueOnce([campaignRow])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'sub-new-123' }]);
      const r3 = await submitPublicAudition(
        new NextRequest('http://localhost/api/audition/retention-rep-112233', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidateName: 'Alex Rivera',
            candidateEmail: 'alex@example.com',
            stateToken: d2.stateToken,
            message: 'Let us meet Friday with the written report, and if we miss I will process the cancel myself.',
          }),
        }),
        { params: Promise.resolve({ slug: 'retention-rep-112233' }) }
      );
      expect(r3.status).toBe(200);
      const d3 = await r3.json();
      expect(d3.done).toBe(true);
      expect(d3.turn).toBe(3);
      expect(d3.submissionId).toBe('sub-new-123');
      expect(d3.scorecard.overallScore).toBeGreaterThan(0);
      expect(mockDispatchOrgWebhookEvent).toHaveBeenCalledWith(
        'org-acme',
        'audition.completed',
        expect.objectContaining({
          submissionId: 'sub-new-123',
          campaignId: 'camp-1',
          candidateEmail: 'alex@example.com',
        }),
      );

      // Duplicate email rejected with 409
      mockSql.mockResolvedValueOnce([campaignRow]).mockResolvedValueOnce([{ id: 'sub-new-123' }]);
      const dupRes = await submitPublicAudition(
        new NextRequest('http://localhost/api/audition/retention-rep-112233', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidateName: 'Alex Rivera',
            candidateEmail: 'alex@example.com',
            message: 'Trying to submit a second time',
          }),
        }),
        { params: Promise.resolve({ slug: 'retention-rep-112233' }) }
      );
      expect(dupRes.status).toBe(409);
    } finally {
      if (prevSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = prevSecret;
    }
  });
});
