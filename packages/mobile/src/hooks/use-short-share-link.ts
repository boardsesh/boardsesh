import { createShortLinkClient } from '@boardsesh/play-view/short-link-client';
import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { getConnectivitySnapshot } from '../lib/connectivity/connectivity-store';
import { BACKEND_URL } from '../lib/env';
import { shareLink, type ShareLinkOptions } from '../lib/share-link';
import { useFeatureFlag } from '../providers/feature-flag-context';

let client: ReturnType<typeof createShortLinkClient> | undefined;
function shortLinks() {
  return (client ??= createShortLinkClient(BACKEND_URL));
}

type PublicUrl = string | null | (() => string | null);

/**
 * Native taps can request a code on demand. Web Share and browser clipboard
 * writes must start during the tap, so prepare a visible target ahead of time.
 * A deferred builder keeps board path generation off the swipe path.
 */
export function useShortShareLink(webTarget: PublicUrl = null) {
  const enabled = useFeatureFlag('short-share-links') === true;
  useEffect(() => {
    if (!enabled || Platform.OS !== 'web' || !webTarget) {
      return;
    }
    const timer = setTimeout(() => {
      if (getConnectivitySnapshot().effectiveOffline) {
        return;
      }
      const url = typeof webTarget === 'function' ? webTarget() : webTarget;
      if (url) {
        void shortLinks().prepare(url);
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [enabled, webTarget]);

  return useCallback(
    async (options: ShareLinkOptions, shorten = true) => {
      const { url, message } = options;
      if (!shorten || !enabled || getConnectivitySnapshot().effectiveOffline) {
        return shareLink(options);
      }
      const links = shortLinks();
      let sharedUrl = links.read(url);
      if (sharedUrl === url) {
        const lookup = links.prepare(url);
        if (Platform.OS !== 'web') {
          sharedUrl = await lookup;
        }
      }
      return shareLink({ ...options, url: sharedUrl, message: message === url ? sharedUrl : message });
    },
    [enabled],
  );
}

/** The sheet can show and copy a ready code while keeping its original QR payload. */
export function useSheetShareUrl(url: string | null): string | null {
  const enabled = useFeatureFlag('short-share-links') === true;
  const [ready, setReady] = useState<{ original: string; short: string }>();
  useEffect(() => {
    if (!enabled || !url || getConnectivitySnapshot().effectiveOffline) {
      return;
    }
    let current = true;
    void shortLinks()
      .prepare(url)
      .then((short) => {
        if (current && short !== url) {
          setReady({ original: url, short });
        }
      });
    return () => {
      current = false;
    };
  }, [enabled, url]);
  return enabled && ready?.original === url ? ready.short : url;
}
