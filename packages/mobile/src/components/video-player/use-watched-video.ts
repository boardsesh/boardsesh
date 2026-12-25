import { isUnfinished, shownPost, shownRow, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { useHostedOnClimb } from '../climb-videos/use-hosted-on-climb';
import { useFollowedPost } from '../video-post/use-followed-post';

/**
 * The video on screen as it is now. The climber's own goes from this phone's queue to the server while
 * they watch it, and one that starts over goes on under another id: `follow` takes that one.
 */
export function useWatchedVideo(opened: ShownVideo): { video: ShownVideo; follow: (id: string) => void } {
  const { boardName, uuid } = opened.climb;
  const { post, follow } = useFollowedPost(
    opened.id,
    { boardName, uuid },
    isUnfinished(opened) ? opened.post?.uri : undefined,
  );
  // The queue hears about its own. Another phone's only shows up in the climb's list, and so does the board of any:
  // the queue doesn't know it, also not for the while it still has one that is live.
  const { rows } = useHostedOnClimb(boardName, uuid, opened.isMine && (isUnfinished(opened) || post !== null));
  const row = rows.find(({ id }) => id === (post?.id ?? opened.id));
  if (post) {
    return { video: shownPost(post, row), follow };
  }
  return { video: row ? shownRow(row) : opened, follow };
}
