import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hasGraphqlErrorCode } from '@boardsesh/graphql/errors';
import { withFeedPage, type FeedPages, type StartedFeed } from '../../lib/climb-videos/feed-pages';
import { whyInFeed } from '../../lib/climb-videos/feed-reason';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { climbVideoFeed } from '../../lib/video-post/climb-video-requests';
import type { LiveList } from './use-video-list';

/** The most the server gives in one page. Starting over asks for that many, because some of it they have. */
const MOST = 20;

const isCursorRefused = (error: unknown) => hasGraphqlErrorCode(error, 'BAD_USER_INPUT');

type Asking = 'no' | 'yes' | 'failed';

/**
 * The feed across climbs, from the page Home already had. It is not a query: a refetch would put what they
 * watched meanwhile at the end, under their finger. It goes with the player, so it never meets another account.
 */
export function useFeedVideos(videos: readonly ShownVideo[], { board, ...start }: StartedFeed): LiveList {
  const { t } = useTranslation('video');
  const [pages, setPages] = useState<FeedPages>(() => ({ ...start, videos }));
  const [asking, setAsking] = useState<Asking>('no');
  const isAsking = useRef(false);
  const hasStartedOver = useRef(false);
  const latest = useRef(pages);

  const askForMore = useCallback(async () => {
    if (isAsking.current || !latest.current.hasMore) {
      return;
    }
    isAsking.current = true;
    setAsking('yes');
    const next = async () => {
      const { after } = latest.current;
      try {
        return await climbVideoFeed(board, after, hasStartedOver.current && after === null ? MOST : undefined);
      } catch (error) {
        if (after === null || hasStartedOver.current || !isCursorRefused(error)) {
          throw error;
        }
        // The server doesn't take this place in the list any more. From the top, once, and what they have stays.
        hasStartedOver.current = true;
        latest.current = { ...latest.current, after: null };
        return climbVideoFeed(board, null, MOST);
      }
    };
    try {
      const page = await next();
      const known = latest.current;
      latest.current = withFeedPage(known, page, goneVideos.get());
      setPages(latest.current);
      // A page with nothing new on it doesn't ask for the one after it by itself, or it could go on to the end.
      const isFruitless = latest.current.hasMore && latest.current.videos === known.videos;
      setAsking(isFruitless ? 'failed' : 'no');
    } catch {
      setAsking('failed');
    } finally {
      isAsking.current = false;
    }
  }, [board]);
  const ask = useCallback(() => void askForMore(), [askForMore]);
  const tryAgain = useCallback(() => {
    // They asked, so a place that is refused again may start over again.
    hasStartedOver.current = hasStartedOver.current && latest.current.after === null;
    ask();
  }, [ask]);

  const { videos: known, reasons, hasMore } = pages;
  const rest = () => {
    if (!hasMore) {
      return 'all';
    }
    return asking === 'failed' ? 'failed' : 'coming';
  };
  const whyOf = useCallback((video: ShownVideo) => whyInFeed(reasons.get(video.id), video, t), [reasons, t]);
  return {
    videos: known,
    rest: rest(),
    loadMore: hasMore && asking === 'no' ? ask : null,
    tryAgain,
    whyOf,
    feed: { board, reasons, after: pages.after, hasMore },
  };
}
