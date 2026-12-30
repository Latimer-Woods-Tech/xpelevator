import React from 'react';
import Link from 'next/link';

export type WorkspaceSurfaceHref =
  | '/admin'
  | '/analytics'
  | '/operator'
  | '/library'
  | '/pricing';

export const WORKSPACE_SURFACES: ReadonlyArray<{
  href: WorkspaceSurfaceHref;
  label: string;
}> = [
  { href: '/admin', label: 'Scenarios & Rubrics' },
  { href: '/analytics', label: 'Team Analytics' },
  { href: '/operator', label: 'Reseller & Branding' },
  { href: '/library', label: 'Scenario Library' },
  { href: '/pricing', label: 'Plans' },
];

export function WorkspaceSubNav({ current }: { current?: WorkspaceSurfaceHref }) {
  return (
    <nav
      aria-label="Workspace sections"
      className="mb-8 flex flex-wrap items-center gap-1.5 rounded-2xl border border-white/10 bg-black/30 p-1.5"
    >
      {WORKSPACE_SURFACES.map((item) => {
        const active = item.href === current;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-medium transition-colors ${
              active
                ? 'bg-amber-300/15 border border-amber-300/40 text-amber-200'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export default WorkspaceSubNav;
