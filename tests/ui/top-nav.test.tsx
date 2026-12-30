// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom" />
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
    [k: string]: unknown;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { TopNav, TOP_NAV_SURFACES } from '@/components/ui/TopNav';

describe('TopNav — 3-surface Midnight Studio navigation', () => {
  it('exposes exactly three primary surfaces: Call Stage, Game Tape, Workspace', () => {
    expect(TOP_NAV_SURFACES.map((s) => s.label)).toEqual([
      'Call Stage',
      'Game Tape',
      'Workspace',
    ]);

    render(<TopNav />);

    const callStageLinks = screen.getAllByRole('link', { name: 'Call Stage' });
    const gameTapeLinks = screen.getAllByRole('link', { name: 'Game Tape' });
    const workspaceLinks = screen.getAllByRole('link', { name: 'Workspace' });

    expect(callStageLinks.length).toBeGreaterThanOrEqual(1);
    expect(callStageLinks[0]).toHaveAttribute('href', '/simulate');
    expect(gameTapeLinks[0]).toHaveAttribute('href', '/sessions');
    expect(workspaceLinks[0]).toHaveAttribute('href', '/admin');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/signin');
  });

  it('shows the signed-in user name and sign-out control when authenticated', () => {
    render(<TopNav user={{ name: 'Jordan Lee' }} signOutAction={() => {}} />);

    expect(screen.getByText('Jordan Lee')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });
});
