/**
 * UI tests for the home page (src/app/page.tsx).
 *
 * page.tsx is a server component that calls auth() — if NextAuth is
 * misconfigured (e.g. missing AUTH_SECRET or undefined GitHub env vars
 * pre-fix), the entire page throws a 500 and *all* client-side fetches
 * (including /api/jobs from /simulate) fail.
 *
 * We test the rendered HTML snapshots for both authenticated and
 * unauthenticated states using a mocked auth module.
 *
 * Environment: jsdom
 * Run:  npx vitest tests/ui/home-page.test.tsx
 */
// @vitest-environment happy-dom

/// <reference types="@testing-library/jest-dom" />
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';

// ── Mock the auth module ──────────────────────────────────────────────────────
const mockAuth = vi.fn();
vi.mock('@/auth', () => ({
  auth: mockAuth,
  signOut: vi.fn(),
  signIn: vi.fn(),
  handlers: {},
}));

// ── Mock next/link ────────────────────────────────────────────────────────────
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

// ─────────────────────────────────────────────────────────────────────────────

async function renderHome() {
  vi.resetModules();
  const { default: Home } = await import('@/app/page');
  // page.tsx is an async server component — await its JSX
  const element = await (Home as () => Promise<React.ReactElement>)();
  return render(element);
}

// ─────────────────────────────────────────────────────────────────────────────

describe('Home page — unauthenticated state', () => {
  beforeEach(() => {
    mockAuth.mockResolvedValue(null);
  });

  it('renders the stage-first headline', async () => {
    await renderHome();
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1).toBeInTheDocument();
    expect(h1.textContent).toMatch(/Practice the hard call before it costs you the customer/i);
  });

  it('shows Sign in link when no session', async () => {
    await renderHome();
    const signInLinks = screen.getAllByRole('link', { name: /sign in/i });
    expect(signInLinks.length).toBeGreaterThanOrEqual(1);
    expect(signInLinks[0]).toHaveAttribute('href', '/auth/signin');
  });

  it('shows the interactive 60-second sandbox and all 3 vertical landing links', async () => {
    await renderHome();
    const main = within(screen.getByRole('main'));
    expect(document.getElementById('sandbox')).toBeInTheDocument();
    expect(main.getByRole('link', { name: /Practitioner Practice Studio/i })).toHaveAttribute(
      'href',
      '/practitioner'
    );
    expect(main.getByRole('link', { name: /Sales Trainers & Consultancies/i })).toHaveAttribute(
      'href',
      '/sales'
    );
    expect(main.getByRole('link', { name: /Contact Center & Front-Desk CX/i })).toHaveAttribute(
      'href',
      '/cx'
    );
  });

  it('does not show Sign out when unauthenticated', async () => {
    await renderHome();
    expect(screen.queryByRole('button', { name: /sign out/i })).not.toBeInTheDocument();
  });

  // Org copy rule: "AI" must never appear as a standalone word in user-facing copy.
  it('never says the banned word "AI"', async () => {
    const { container } = await renderHome();
    expect(container.textContent ?? '').not.toMatch(/\bAI\b/);
  });

  it('renders the wholesale pricing strip linking to /pricing and operator signup', async () => {
    await renderHome();
    const main = within(screen.getByRole('main'));
    expect(main.getByText(/\$9/)).toBeInTheDocument();
    expect(main.getByText(/\$19/)).toBeInTheDocument();
    expect(main.getByText(/\$39/)).toBeInTheDocument();
    expect(main.getByRole('link', { name: /Compare Plans/i })).toHaveAttribute('href', '/pricing');
    expect(main.getByRole('link', { name: /Claim Operator Seat/i })).toHaveAttribute(
      'href',
      '/auth/signin?intent=operator'
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('Home page — authenticated state', () => {
  beforeEach(() => {
    mockAuth.mockResolvedValue({
      user: { id: 'user-1', name: 'Alex Trainer', email: 'alex@example.com' },
    });
  });

  it('shows welcome message with user name', async () => {
    await renderHome();
    expect(screen.getByText(/Alex Trainer/i)).toBeInTheDocument();
  });

  it('shows Sign out button when authenticated', async () => {
    await renderHome();
    expect(screen.getByRole('button', { name: /sign out/i })).toBeInTheDocument();
  });

  it('does NOT show Sign in link when authenticated', async () => {
    await renderHome();
    expect(screen.queryByRole('link', { name: /sign in/i })).not.toBeInTheDocument();
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('Home page — auth() throws (misconfigured auth)', () => {
  it('re-throws auth errors so Next.js can render error boundary', async () => {
    mockAuth.mockRejectedValue(new Error('AUTH_SECRET not set'));
    vi.resetModules();
    const { default: Home } = await import('@/app/page');
    await expect(
      (Home as () => Promise<React.ReactElement>)()
    ).rejects.toThrow('AUTH_SECRET not set');
  });
});
