import { useState } from 'react';
import type { PostedClimb } from '../../lib/video-post/video-post';
import { useVideoPost, useVideoPosts } from '../../lib/video-post/use-video-posts';
import type { PostView } from '../../lib/video-post/post-views';

/**
 * One video from Post until it is live, and after that: the queue forgets a finished one, and the
 * screen still has to say it is there. A video the server gave up on goes up again under another id,
 * by itself or by Try again, and this goes along with it. Null for as long as the queue never had it.
 *
 * `uri` is the phone's copy of one that was not live when it was last seen: it can have another id by now.
 */
export function useFollowedPost(
  id: string,
  { boardName, uuid }: Pick<PostedClimb, 'boardName' | 'uuid'>,
  uri?: string,
) {
  const [followed, follow] = useState(id);
  const [last, setLast] = useState<PostView | null>(null);
  const known = useVideoPost(followed);
  const onClimb = useVideoPosts({ boardName, climbUuid: uuid });
  // The new id keeps the phone's copy. Two posts of one clip are as long and as large, but never share a copy.
  const file = last?.status.kind === 'live' ? undefined : (last?.uri ?? uri);
  const again = known === null && file !== undefined ? onClimb.find((each) => each.uri === file) : undefined;
  if (again) {
    follow(again.id);
  }
  const post = known ?? again ?? last;
  if (post !== last) {
    setLast(post);
  }
  return { post, follow };
}
