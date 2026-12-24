import { useState } from 'react';
import type { PostedClimb } from '../../lib/video-post/video-post';
import { useVideoPost, useVideoPosts } from '../../lib/video-post/use-video-posts';
import type { PostView } from '../../lib/video-post/post-views';

/**
 * One video from Post until it is live, and after that: the queue forgets a finished one, and the
 * screen still has to say it is there. A video the server gave up on goes up again under another id,
 * by itself or by Try again, and this goes along with it. Null for as long as the queue never had it.
 */
export function useFollowedPost(id: string, { boardName, uuid }: Pick<PostedClimb, 'boardName' | 'uuid'>) {
  const [followed, follow] = useState(id);
  const [last, setLast] = useState<PostView | null>(null);
  const known = useVideoPost(followed);
  const onClimb = useVideoPosts({ boardName, climbUuid: uuid });
  const isOver = last === null || last.status.kind === 'live';
  // The new id keeps the phone's copy. Two posts of one clip are as long and as large, but never share a copy.
  const again = known === null && !isOver ? onClimb.find(({ uri }) => uri === last.uri) : undefined;
  if (again) {
    follow(again.id);
  }
  const post = known ?? again ?? last;
  if (post !== last) {
    setLast(post);
  }
  return { post, follow };
}
