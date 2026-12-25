import { useEffect } from 'react';
import { useRouter, useSegments } from 'expo-router';
import { useConsentSettled } from '../../lib/consent-hooks';
import { useLaunchHoldReleased } from '../../lib/launch-hold';
import { openSharedVideo, startSharedVideos } from '../../lib/share-video/receive-video';
import { useUnopenedVideo } from '../../lib/share-video/use-shared-video';
import { useAuth } from '../../providers/auth-provider';

/** These leave by themselves, and would take whatever was opened on top of them along. */
const PASSING_ROUTES: ReadonlySet<string> = new Set(['auth', 'privacy-consent']);

/**
 * Opens "Which climb?" for a video that another app shared, as soon as it can: once somebody is signed in,
 * has answered the privacy question, and no update is about to start the app over.
 */
export function useOpenSharedVideo(): void {
  const router = useRouter();
  const [route]: readonly string[] = useSegments();
  const isOnScreen = route === 'share-video';
  // No route is the app's own start, where it is for a moment after a launch and after signing in. It goes on
  // to Climbs or Home by replacing whatever is on top.
  const isPassing = route === undefined || PASSING_ROUTES.has(route);
  const { isAuthenticated } = useAuth();
  const isConsentSettled = useConsentSettled();
  const isLaunched = useLaunchHoldReleased();
  const waitingId = useUnopenedVideo()?.id;
  useEffect(startSharedVideos, []);
  useEffect(() => {
    if (waitingId === undefined || !isAuthenticated || !isConsentSettled || !isLaunched || isPassing) {
      return;
    }
    openSharedVideo(waitingId);
    if (isOnScreen) {
      // One at a time: the new one takes the place of the one they were looking at.
      router.setParams({ id: waitingId });
    } else {
      // On top of whatever is open. A Post screen with an edit in it is still there afterwards.
      router.push({ pathname: '/share-video', params: { id: waitingId } });
    }
  }, [waitingId, isAuthenticated, isConsentSettled, isLaunched, isPassing, isOnScreen, router]);
}
