import { useCallback, useRef } from 'react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useQueueSessionId } from '../../providers/queue-provider';
import type { LiveCardModel } from './live-session-model';

/** Opens a live session from Home: the join preview, or Record for the one this phone is in. */
export function useOpenLiveSession(): (session: LiveCardModel) => void {
  const router = useRouter();
  const { sessionId: queueSessionId } = useQueueSessionId();
  const queueSessionIdRef = useRef(queueSessionId);
  queueSessionIdRef.current = queueSessionId;
  return useCallback(
    (session) => {
      hapticLight();
      track(SHARED_EVENTS.LiveSessionCardTapped, {
        surface: 'home_rail',
        reason: session.reasons[0] ?? null,
        viewerIsMember: session.viewerIsMember,
        participantCount: session.participantCount,
      });
      // The session this phone is in lives on the Record tab. A roster the
      // backend says we are on but this phone is not (another device) goes
      // through the join preview, which knows how to rejoin.
      if (session.viewerIsMember && session.sessionId === queueSessionIdRef.current) {
        router.navigate('/(tabs)/record');
        return;
      }
      router.push({ pathname: '/join/[sessionId]', params: { sessionId: session.sessionId, source: 'home_rail' } });
    },
    [router],
  );
}
