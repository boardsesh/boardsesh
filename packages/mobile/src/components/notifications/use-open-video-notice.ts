import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { mergeVideos, videosOf } from '../../lib/climb-videos/merge-videos';
import { shownRow } from '../../lib/climb-videos/shown-video';
import { climbVideosKey } from '../../lib/climb-videos/video-lists';
import { climbVideo, climbVideoAccess, climbVideos, type ClimbVideo } from '../../lib/video-post/climb-video-requests';
import { useSheetPresentation } from '../../providers/sheet-presentation-provider';
import { openVideo, type CommentsAt } from '../video-player/open-video';
import { useAskOnTap } from './use-ask-on-tap';
import { useLeavePlayerBelow } from './use-leave-player-below';

export type OpenVideoNotice = {
  videoId: string;
  /** For a notice about a comment. The video opens with its comments up, or not at all. */
  commentsAt?: CommentsAt;
  /** Opens something else when the video can't be watched. Without it they are told why. */
  openInstead?: () => void;
  /** For a push: whether it was for the account that is signed in now. */
  isTheirs?: (video: ClimbVideo) => boolean | Promise<boolean>;
  /** When the video opens. */
  onOpened?: () => void;
};

/** The rest of the climb's videos, to swipe on to. Without them it still opens, and the player asks again. */
async function listAround({ boardName, climbUuid }: ClimbVideo): Promise<readonly ClimbVideo[] | null> {
  try {
    return await climbVideos(boardName, climbUuid);
  } catch {
    return null;
  }
}

const isLive = ({ state, removedReason }: ClimbVideo) => state === 'READY' && removedReason === null;

/**
 * Opens the video that a notice is about, from the inbox or as a push. Their own opens straight on why it is
 * off the climb when it is. A notice says how it was, so the server is asked how it is now: it can have been
 * deleted since. `isSuperseded` is true once they tapped another one.
 */
export function useOpenVideoNotice(): (notice: OpenVideoNotice, isSuperseded: () => boolean) => void {
  const client = useQueryClient();
  const { t } = useTranslation('notifications');
  const { askOnTap, say } = useAskOnTap();
  const { dismissAllAndWait } = useSheetPresentation();
  const leaveClimb = useLeavePlayerBelow();

  const open = (notice: OpenVideoNotice, isSuperseded: () => boolean) => {
    const { videoId, commentsAt, openInstead, isTheirs, onOpened } = notice;
    const ask = async (account: number, isLate: () => boolean) => {
      // Not through a query: without a signal that one waits for it, and opens the video whenever it is back.
      const row = await climbVideo(videoId);
      // Comments are only on a video that others can watch, also when it is their own.
      if (!row || (commentsAt && !isLive(row))) {
        if (openInstead) {
          return openInstead;
        }
        // Whoever can't watch videos gets nothing, also not of their own. Then nobody knows that it is gone.
        if (!row && !(await climbVideoAccess()).canWatch) {
          return () => say(t('explain.videoNotNowTitle'), t('explain.videoNotNowBody'));
        }
        const why = commentsAt ? t('explain.videoAwayBody') : t('explain.videoGoneBody');
        return () => say(t('explain.videoGoneTitle'), why);
      }
      if (isTheirs && !(await isTheirs(row))) {
        return () => say(t('explain.videoNotTheirsTitle'), t('explain.videoNotTheirsBody'));
      }
      const { boardName, climbUuid } = row;
      const rows = await listAround(row);
      if (!isLate()) {
        // The player would open under a sheet, where nobody sees it.
        await dismissAllAndWait();
      }
      return () => {
        if (rows) {
          client.setQueryData(climbVideosKey(account, boardName, climbUuid), rows);
        }
        const video = shownRow(row);
        // As the climb's own page has them.
        const around = {
          posts: [],
          rows: rows ?? [],
          gone: goneVideos.get(),
          links: [],
          linkKey: () => '',
          linkOf: (link: never) => link,
        };
        const from = { kind: 'climb', boardName, uuid: climbUuid, name: video.climb.name } as const;
        const list = { videos: videosOf(mergeVideos(around)), from };
        openVideo({ video, list, leaveClimb, source: 'notice', ...(commentsAt ? { commentsAt } : { whyFirst: true }) });
        onOpened?.();
      };
    };
    void askOnTap({ ask, isSuperseded, openInstead, source: 'climb-video', op: 'open-notice' });
  };
  const latest = useRef(open);
  latest.current = open;
  return useCallback((...tapped) => latest.current(...tapped), []);
}
