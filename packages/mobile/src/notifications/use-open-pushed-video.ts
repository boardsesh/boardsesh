import { useCallback, useRef } from 'react';
import { useOpenVideoNotice } from '../components/notifications/use-open-video-notice';
import { useMarkGroupAsRead } from '../lib/graphql/hooks/use-notifications';
import { isInTheirInbox } from '../lib/video-post/climb-video-notice-requests';
import type { VideoCommentPush } from './video-comment-push';

/**
 * What a tap on a push about a comment on a video does: the same as its row in the inbox. Somebody else can
 * have signed in since it came, so it opens only when it was for them.
 */
export function useOpenPushedVideo(): (push: VideoCommentPush) => void {
  const openVideoNotice = useOpenVideoNotice();
  const { mutate: markGroupAsRead } = useMarkGroupAsRead();
  const taps = useRef(0);
  return useCallback(
    ({ type, videoId, notificationUuid, commentsAt }) => {
      taps.current += 1;
      const tap = taps.current;
      openVideoNotice(
        {
          videoId,
          commentsAt,
          isTheirs: ({ isMine }) =>
            type === 'comment_on_climb_video' ? isMine : notificationUuid !== null && isInTheirInbox(notificationUuid),
          onOpened: () => markGroupAsRead({ type, entityType: 'climb_video', entityId: videoId }),
        },
        () => tap !== taps.current,
      );
    },
    [openVideoNotice, markGroupAsRead],
  );
}
