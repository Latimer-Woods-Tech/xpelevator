'use client';

import { useEffect, useState } from 'react';

type Mode = 'system' | 'light' | 'paper' | 'dark';

interface SkinApi {
  setMode(mode: Mode): void;
  getMode(): Mode;
}

const OPTIONS: { mode: Mode; label: string }[] = [
  { mode: 'system', label: 'System' },
  { mode: 'light', label: 'Light' },
  { mode: 'paper', label: 'Paper' },
  { mode: 'dark', label: 'Dark' },
];

function api(): SkinApi | undefined {
  return (window as unknown as { lwtSkin?: SkinApi }).lwtSkin;
}

export function AppearanceToggle() {
  const [mode, setMode] = useState<Mode>('system');

  useEffect(() => {
    const sync = () => setMode(api()?.getMode() ?? 'system');
    sync();
    window.addEventListener('lwt-skin-change', sync);
    return () => window.removeEventListener('lwt-skin-change', sync);
  }, []);

  return (
    <aside className="appearance" aria-label="Appearance">
      {OPTIONS.map((o) => (
        <button
          key={o.mode}
          type="button"
          aria-pressed={mode === o.mode}
          onClick={() => {
            api()?.setMode(o.mode);
            setMode(o.mode);
          }}
        >
          {o.label}
        </button>
      ))}
    </aside>
  );
}
