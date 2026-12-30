import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useSegments } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { shownPost } from '../../lib/climb-videos/shown-video';
import { nowMs } from '../../lib/clock';
import { contentAudience } from '../../lib/graphql/content-audience';
import { isToastInSight } from '../../lib/route-segments';
import { takeNoticed } from '../../lib/video-post/noticed-posts';
import type { PostView } from '../../lib/video-post/post-views';
import { postingRun } from '../../lib/video-post/use-posting-now';
import { useToast } from '../../providers/toast-provider';
import { openVideo } from '../video-player/open-video';

/** After this it is old news, and the card and the row have said it. */
const NEWS_FOR_MS = { underCover: 30_000, away: 60_000 };

/** `isTold`: a message on the phone said they are up. Then only who can watch them is left to say, at any time. */
type Done = { up: readonly PostView[]; until: number; isTold?: boolean };

/** Its log never reached the server, or not yet. Without an answer it counts as up, as the sheet says too. */
const isOnlyTheirs = ({ id }: PostView): Promise<boolean> =>
  contentAudience('beta', id).then(
    ({ audience, canEdit }) => !canEdit && audience === 'only_me',
    () => false,
  );

/**
 * Says once that everything they posted is up, where and when a message can be seen: not under a page that covers it
 * and not while they are in another app. It waits for them for a moment, and then it doesn't come any more.
 */
export function PostedToast({ owner }: { owner: string }) {
  const { t } = useTranslation('video');
  const { showToast } = useToast();
  const segments: readonly string[] = useSegments();
  const waiting = useRef<Done | null>(null);

  /** `isToldAlready`: a message on the phone said they are up, while they were away. Not who can watch them. */
  const say = async (up: readonly PostView[], isToldAlready: boolean) => {
    const isTheirs = await Promise.all(up.map(isOnlyTheirs));
    const unseen = up.filter((_post, index) => isTheirs[index]);
    const about = unseen.length > 0 ? unseen : up;
    const videos = about.map((post) => shownPost(post)).reverse();
    const [video] = videos;
    const watch = {
      label: t('postingNow.watch'),
      onPress: () => openVideo({ video, list: { videos, from: { kind: 'climber', userId: owner } }, source: 'notice' }),
    };
    if (unseen.length > 0) {
      showToast(t('postingNow.onlyYou', { count: unseen.length }), 'warning', undefined, watch);
    } else if (!isToldAlready) {
      showToast(t('postingNow.toast', { count: up.length }), 'success', undefined, watch);
    }
  };
  const sayIfSeen = () => {
    const done = waiting.current;
    if (!done || AppState.currentState !== 'active') {
      return;
    }
    const isTold = done.isTold === true || takeNoticed(done.up.map(({ id }) => id));
    if (nowMs() > done.until && !isTold) {
      waiting.current = null;
    } else if (isToastInSight(segments)) {
      waiting.current = null;
      void say(done.up, isTold);
    } else {
      waiting.current = { ...done, isTold };
    }
  };
  const latest = useRef(sayIfSeen);
  latest.current = sayIfSeen;

  useEffect(
    () =>
      postingRun.onDone((up) => {
        const isAway = AppState.currentState !== 'active';
        waiting.current = { up, until: nowMs() + (isAway ? NEWS_FOR_MS.away : NEWS_FOR_MS.underCover) };
        latest.current();
      }),
    [],
  );
  // The page that covered it has closed.
  useEffect(() => latest.current(), [segments]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', () => latest.current());
    return () => subscription.remove();
  }, []);
  return null;
}
