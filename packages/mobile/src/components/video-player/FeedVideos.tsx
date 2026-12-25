import type { ComponentProps } from 'react';
import type { StartedFeed } from '../../lib/climb-videos/feed-pages';
import { FeedEnd } from './FeedEnd';
import type { VideoList } from './open-video';
import { useFeedVideos } from './use-feed-videos';
import { VideoPager } from './VideoPager';

type FeedVideosProps = Omit<ComponentProps<typeof VideoPager>, 'list' | 'renderEnd'> & {
  list: VideoList;
  feed: StartedFeed;
};

/** Fresh beta from Home, in the player: videos on many climbs, and each says why it is there. */
export function FeedVideos({ list, feed, ...page }: FeedVideosProps) {
  const live = useFeedVideos(list.videos, feed);
  return (
    <VideoPager
      {...page}
      list={live}
      renderEnd={(end) => <FeedEnd {...end} rest={live.rest} onTryAgain={live.tryAgain} />}
    />
  );
}
