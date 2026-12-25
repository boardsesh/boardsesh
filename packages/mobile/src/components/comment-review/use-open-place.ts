import { useCallback, useRef, useState } from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { aboutBoardHref } from '../../lib/boards/about-board-href';
import { shownRow } from '../../lib/climb-videos/shown-video';
import { commentedVideo, type CommentReviewItem } from '../../lib/comment-review/comment-review-requests';
import { hapticLight } from '../../lib/haptics';
import { useAskOnTap } from '../notifications/use-ask-on-tap';
import { openVideo } from '../video-player/open-video';

/** The comments on one thing. */
export type OpenThread = Pick<CommentReviewItem, 'entityType' | 'entityId'>;

/**
 * Opens what a comment is on, over the queue. A climb, a log, a playlist and a proposal come without what the app
 * needs to open them (the board of the climb, for one), so there it is the thread that opens.
 */
export function useOpenPlace() {
  const { t } = useTranslation('video');
  const { askOnTap, say } = useAskOnTap();
  const [thread, setThread] = useState<OpenThread | null>(null);
  /** The comment whose video is being asked for. */
  const [openingUuid, setOpeningUuid] = useState<string | null>(null);
  const taps = useRef(0);

  const openPlace = useCallback(
    async ({ commentUuid, entityType, entityId }: CommentReviewItem) => {
      hapticLight();
      taps.current += 1;
      const tap = taps.current;
      const isSuperseded = () => taps.current !== tap;
      setOpeningUuid(null);
      switch (entityType) {
        case 'climb_video':
          setOpeningUuid(commentUuid);
          await askOnTap({
            ask: async () => {
              const video = await commentedVideo(entityId);
              return () =>
                video
                  ? openVideo({ video: shownRow(video), isForWork: true })
                  : say(t('review.comments.noVideo'), t('review.comments.noVideoBody'));
            },
            isSuperseded,
            source: 'comment-report',
            op: 'open-video',
          });
          if (!isSuperseded()) {
            setOpeningUuid(null);
          }
          return;
        case 'session':
          router.push({ pathname: '/moderation/session/[sessionId]', params: { sessionId: entityId } });
          return;
        case 'gym':
          router.push({ pathname: '/moderation/gym/[gym]', params: { gym: entityId } });
          return;
        case 'board':
          router.push(aboutBoardHref(entityId));
          return;
        default:
          setThread({ entityType, entityId });
      }
    },
    [askOnTap, say, t],
  );
  const closeThread = useCallback(() => setThread(null), []);
  return { openPlace, openingUuid, thread, closeThread };
}
