'use client';

import { useCallback, useMemo, useState } from 'react';
import { useMarketingSession } from '@/app/components/marketing/marketing-session-store';
import { refreshAccessToken } from '@/app/lib/auth/browser-access-token';
import { sessionViewerKey, sessionViewerOf } from '@/app/lib/auth/session-guard';

/**
 * Who a video request is asked as. A signed-in visitor is asked as themselves, so their blocks and
 * their own reports hold on www too; somebody signed out is asked anonymously. `key` names the
 * account and changes when another one signs in: links fetched for one account are dropped then.
 * `token` can change under the same key (the browser token is refreshed every few minutes).
 *
 * Not ready: still waiting, or (`failed`) a signed-in visitor whose token didn't come. A failed
 * viewer is never asked as anonymous instead; `retry` asks for the token again.
 */
export type VideoViewer =
  | { ready: false; failed?: false }
  | { ready: false; failed: true; retry: () => void }
  | { ready: true; token: string | null; key: string };

const WAITING: VideoViewer = { ready: false };
const ANONYMOUS: VideoViewer = { ready: true, token: null, key: sessionViewerKey(null) };

export function useVideoViewer(): VideoViewer {
  const { session, token, tokenFailed } = useMarketingSession();
  const [isRetrying, setIsRetrying] = useState(false);
  const retry = useCallback(() => {
    setIsRetrying(true);
    // The tab's one token refresh: it joins one in flight, and never rejects.
    void refreshAccessToken().finally(() => setIsRetrying(false));
  }, []);
  return useMemo(() => {
    if (session.status === 'unauthenticated') {
      return ANONYMOUS;
    }
    // Until the session is known, or a signed-in visitor's token has arrived, nothing is asked:
    // asking anonymously meanwhile would skip the blocks of somebody who is signed in.
    if (session.status !== 'authenticated') {
      return WAITING;
    }
    if (!token) {
      return tokenFailed && !isRetrying ? { ready: false, failed: true, retry } : WAITING;
    }
    return { ready: true, token, key: sessionViewerKey(sessionViewerOf(session.data)) };
  }, [session, token, tokenFailed, isRetrying, retry]);
}
