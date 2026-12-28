import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockSql,
  mockRequireAuth,
  mockGetOrgGovernanceTarget,
  mockRecordAudit,
  mockEnforceRateLimit,
} = vi.hoisted(() => ({
  mockSql: vi.fn(),
  mockRequireAuth: vi.fn(),
  mockGetOrgGovernanceTarget: vi.fn(),
  mockRecordAudit: vi.fn(async () => undefined),
  mockEnforceRateLimit: vi.fn(async () => null),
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

  it('public POST /api/audition/[slug] persists submission on turn 3 and returns scorecard + submissionId', async () => {
    mockSql
      .mockResolvedValueOnce([
        {
          id: 'camp-1',
          orgId: 'org-acme',
          slug: 'retention-rep-112233',
          title: 'Retention Rep Audition',
          roleName: 'Retention Specialist',
          scenarioId: 'angry-churn',
          active: true,
        },
      ])
      .mockResolvedValueOnce([{ id: 'sub-new-123' }]);

    const res = await submitPublicAudition(
      new NextRequest('http://localhost/api/audition/retention-rep-112233', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateName: 'Alex Rivera',
          candidateEmail: 'alex@example.com',
          history: [
            { role: 'customer', content: 'Two outages in three weeks cost my team half a day.' },
            {
              role: 'user',
              content:
                'I understand how unacceptable that outage impact was. Can you tell me which pickups were hit?',
            },
            { role: 'customer', content: 'Four client pickups missed yesterday.' },
            {
              role: 'user',
              content:
                'That is on us. I will personally own the root cause audit and send a credit today.',
            },
          ],
          message:
            'Let us schedule a 15-minute check-in on Friday with the written report, and if we miss, I will process the cancel myself.',
        }),
      }),
      { params: Promise.resolve({ slug: 'retention-rep-112233' }) }
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.done).toBe(true);
    expect(data.turn).toBe(3);
    expect(data.maxTurns).toBe(3);
    expect(data.submissionId).toBe('sub-new-123');
    expect(data.scorecard).toBeDefined();
    expect(data.scorecard.overallScore).toBeGreaterThan(0);
    expect(mockSql).toHaveBeenCalledTimes(2);
    expect(mockEnforceRateLimit).toHaveBeenCalledWith(expect.anything(), 'audition-submit', {
      limit: 30,
      windowMs: 60_000,
    });
  });
});
