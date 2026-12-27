'use client';

import * as React from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { useSettings } from '@/lib/settings/store';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const load = useSettings((s) => s.load);
  const loaded = useSettings((s) => s.loaded);
  // hydrate settings from Dexie once
  if (typeof window !== 'undefined' && !loaded) {
    void load();
  }
  // Suspense boundary: usePathname()/useSearchParams() inside the shell are
  // client hooks that must not run during static prerender of dynamic routes.
  return (
    <React.Suspense fallback={<div className="flex h-dvh w-full items-center justify-center bg-canvas text-[12px] text-ink-3">HANZI LAB</div>}>
      <AppShell>{children}</AppShell>
    </React.Suspense>
  );
}
