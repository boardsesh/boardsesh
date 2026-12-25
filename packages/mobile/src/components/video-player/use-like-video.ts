import { useCallback, useEffect, useRef } from 'react';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import { announceQueued } from '../../lib/announce-queued';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useVideoLike } from '../../lib/climb-videos/use-video-like';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { videoLikes } from '../../lib/climb-videos/video-likes';
import { getConnectivitySnapshot } from '../../lib/connectivity/connectivity-store';
import { useVote } from '../../lib/graphql/hooks';
import { hapticLight } from '../../lib/haptics';
import { openSignIn } from '../../lib/routing/open-sign-in';
import { useAuth } from '../../providers/auth-provider';
import { likeButton } from './like-button';
import type { RailButton } from './VideoRail';

type LikeVideoOptions = {
  video: ShownVideo;
  /** Not for one that others can't watch, nor for an admin with a report to decide. */
  canLike: boolean;
  /** The page in front of them. */
  isActive: boolean;
  /** Closes the player first, for another screen. */
  leave: (then: () => void) => void;
};

/**
 * The heart and the double tap on one video. Both are the app's own vote, on `climb_video`. What the climber
 * sees changes at once, on every screen that has the video (`videoLikes`), and goes back when it did not save.
 */
export function useLikeVideo({ video, canLike, isActive, leave }: LikeVideoOptions): {
  button: RailButton | null;
  /** Null when there is nothing to like. False when it was not liked, and then they were told why. */
  onDoubleTap: (() => boolean) | null;
} {
  const { t } = useTranslation('video');
  const { t: feedText } = useTranslation('feed');
  const { t: sessionText } = useTranslation('session');
  const { id, like: listed } = video;
  const like = useVideoLike(video);
  const { isAuthenticated } = useAuth();
  const { mutateAsync: vote } = useVote();
  const client = useQueryClient();
  const tell = useTell();
  const isInFront = useRef(false);
  useEffect(() => {
    isInFront.current = isActive;
    return () => {
      isInFront.current = false;
    };
  }, [isActive]);

  const wish = useCallback(
    (liked: boolean): boolean => {
      if (!isAuthenticated) {
        leave(() => openSignIn(router, 'root'));
        return false;
      }
      if (getConnectivitySnapshot().effectiveOffline) {
        void tell(t('player.likeOffline'));
        return false;
      }
      hapticLight();
      const cast = async (wantVoted: boolean) => {
        const { userVote, upvotes } = await vote({ entityType: 'climb_video', entityId: id, value: 1, wantVoted });
        return { liked: userVote === 1, count: upvotes };
      };
      void videoLikes.wish(id, liked, listed, cast).then(({ hasFailed, isLost }) => {
        if (hasFailed) {
          // It may have arrived all the same, with only the answer lost.
          refreshVideoLists(client);
        }
        if (isLost && isInFront.current) {
          void tell(t('place.notSaved'));
        }
      });
      return true;
    },
    [isAuthenticated, leave, tell, t, vote, id, listed, client],
  );
  const isLiked = useCallback(() => (videoLikes.get(id) ?? listed).liked, [id, listed]);
  const toggle = useCallback(() => wish(!isLiked()), [wish, isLiked]);
  const toggleInMenu = useCallback(() => {
    if (toggle()) {
      const { count } = videoLikes.get(id) ?? listed;
      announceQueued(sessionText('mobile.climberLogs.likeCount', { count }));
    }
  }, [toggle, id, listed, sessionText]);
  const onDoubleTap = useCallback(() => {
    // Never takes a like back: a second heart says the same as the first.
    if (isLiked()) {
      hapticLight();
      return true;
    }
    return wish(true);
  }, [wish, isLiked]);
  return {
    button: canLike ? { ...likeButton(like, toggle, t, feedText), onMenuPress: toggleInMenu } : null,
    onDoubleTap: canLike ? onDoubleTap : null,
  };
}
