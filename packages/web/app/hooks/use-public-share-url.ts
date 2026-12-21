'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { createShortLinkClient } from '@boardsesh/play-view/short-link-client';
import { useFeatureFlag } from '@/app/components/providers/feature-flags-provider';
import { shareWithFallback } from '@/app/lib/share-utils';
import { getPublicBackendHttpUrl } from '@/app/lib/backend-url';

/** Prepare only the visible share destination. The actual click must remain synchronous. */
export function usePublicShareUrl(path: string, available = true) {
  const enabled = useFeatureFlag('short-share-links') === true && available;
  const client = useRef<ReturnType<typeof createShortLinkClient> | null>(null);

  useEffect(() => {
    if (!enabled || window.location.origin !== 'https://www.boardsesh.com') {
      return;
    }
    const backend = getPublicBackendHttpUrl();
    if (!backend) {
      return;
    }
    const url = window.location.origin + path;
    let current = true;
    // Keep the board catalogue out of the site's initial header bundle.
    void import('@boardsesh/play-view/short-link-client')
      .then(({ createShortLinkClient }) => {
        if (!current) {
          return;
        }
        client.current ??= createShortLinkClient(backend);
        void client.current.prepare(url);
      })
      .catch(() => {
        // A failed chunk load leaves the original share URL available.
      });
    return () => {
      current = false;
    };
  }, [enabled, path]);

  return useCallback(() => {
    const original = window.location.origin + path;
    if (!enabled || !client.current) {
      return original;
    }
    const ready = client.current.read(original);
    if (ready === original) {
      // Warm a later tap after a failed lookup or an expired entry.
      void client.current.prepare(original);
    }
    return ready;
  }, [enabled, path]);
}

/** Keep the fallback and the native share call in the same browser gesture. */
export function usePublicShare(path: string, available = true) {
  const readUrl = usePublicShareUrl(path, available);
  return useCallback(
    (options: Omit<Parameters<typeof shareWithFallback>[0], 'url'>) =>
      shareWithFallback({ ...options, url: readUrl() }),
    [readUrl],
  );
}
