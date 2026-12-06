'use client';

import { useEffect } from 'react';

/** Registers /sw.js (installable PWA). Not in `next dev`, where it would cache dev builds. */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Without the worker the app works the same; it only cannot be installed.
    });
  }, []);
  return null;
}
