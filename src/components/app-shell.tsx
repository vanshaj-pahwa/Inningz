'use client';

import { useEffect, Suspense } from 'react';
import { usePathname } from 'next/navigation';
import OfflineBanner from './offline-banner';
import BottomNav from './bottom-nav';
import MatchAlerts from './match-alerts';
import { recordNavigation } from '@/lib/nav-history';

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  // Track in-app navigation synchronously during render so child useEffects
  // (e.g. the match page back button) see an up-to-date count when they mount.
  recordNavigation(pathname);

  // No splash screen: a live-scores app should show the score, not a logo.

  // Register service worker for PWA
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);

  return (
    <>
      <OfflineBanner />
      {children}
      <MatchAlerts />
      <Suspense fallback={null}>
        <BottomNav />
      </Suspense>
    </>
  );
}
