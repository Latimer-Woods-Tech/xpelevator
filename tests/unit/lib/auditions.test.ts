import { describe, it, expect } from 'vitest';
import {
  generateAuditionSlug,
  validateAuditionCreateInput,
  rankAuditionSubmissions,
} from '@/lib/auditions';

describe('auditions pure helpers', () => {
  describe('generateAuditionSlug', () => {
    it('creates a URL-safe slug with a 6-character random hex suffix', () => {
      const slug = generateAuditionSlug('Senior AE — Q4 Hiring!');
      expect(slug).toMatch(/^senior-ae-q4-hiring-[0-9a-f]{6}$/);
    });

    it('falls back cleanly when title has only punctuation', () => {
      const slug = generateAuditionSlug('!!!');
      expect(slug).toMatch(/^audition-[0-9a-f]{6}$/);
    });

    it('generates distinct slugs across repeated calls', () => {
      const a = generateAuditionSlug('Support Lead');
      const b = generateAuditionSlug('Support Lead');
      expect(a).not.toBe(b);
    });
  });

  describe('validateAuditionCreateInput', () => {
    it('accepts valid input with a known public sandbox scenario', () => {
      const result = validateAuditionCreateInput({
        title: 'Q4 Account Executive Audition',
        roleName: 'Account Executive',
        scenarioId: 'price-shock',
        orgId: 'org-123',
      });

      expect(result).toEqual({
        ok: true,
        data: {
          title: 'Q4 Account Executive Audition',
          roleName: 'Account Executive',
          scenarioId: 'price-shock',
          orgId: 'org-123',
        },
      });
    });

    it('rejects titles shorter than 3 or longer than 120 characters', () => {
      expect(
        validateAuditionCreateInput({
          title: 'Hi',
          roleName: 'Rep',
          scenarioId: 'angry-churn',
        }).ok
      ).toBe(false);

      expect(
        validateAuditionCreateInput({
          title: 'A'.repeat(121),
          roleName: 'Rep',
          scenarioId: 'angry-churn',
        }).ok
      ).toBe(false);
    });

    it('rejects roleName shorter than 2 or longer than 80 characters', () => {
      expect(
        validateAuditionCreateInput({
          title: 'Valid Title',
          roleName: 'A',
          scenarioId: 'angry-churn',
        }).ok
      ).toBe(false);

      expect(
        validateAuditionCreateInput({
          title: 'Valid Title',
          roleName: 'R'.repeat(81),
          scenarioId: 'angry-churn',
        }).ok
      ).toBe(false);
    });

    it('rejects unknown scenarioId values', () => {
      const result = validateAuditionCreateInput({
        title: 'Valid Title',
        roleName: 'Customer Success',
        scenarioId: 'not-a-real-scenario',
      });
      expect(result.ok).toBe(false);
    });
  });

  describe('rankAuditionSubmissions', () => {
    it('sorts by overallScore DESC then completedAt ASC and attaches 1..N ranks', () => {
      const rows = [
        { id: 's1', overallScore: 7.4, completedAt: '2026-12-01T10:00:00Z' },
        { id: 's2', overallScore: 8.8, completedAt: '2026-12-01T12:00:00Z' },
        { id: 's3', overallScore: 8.8, completedAt: '2026-12-01T09:00:00Z' },
        { id: 's4', overallScore: 6.1, completedAt: '2026-12-01T08:00:00Z' },
      ];

      const ranked = rankAuditionSubmissions(rows);

      expect(ranked.map((r) => ({ id: r.id, rank: r.rank }))).toEqual([
        { id: 's3', rank: 1 },
        { id: 's2', rank: 2 },
        { id: 's1', rank: 3 },
        { id: 's4', rank: 4 },
      ]);
      // Does not mutate original array
      expect(rows[0].id).toBe('s1');
    });
  });
});
