import type { VideoThumbnail } from 'expo-video';
import { coverTime } from '@boardsesh/video-edit';
import type { PostView } from '../video-post/post-views';
import { openForStill } from './video-still';

const LONGEST_SIDE = 480;
/** More than anyone has on its way at once. */
const MOST_KEPT = 12;
/** The first can come while the file is still being copied. */
const MOST_TRIES = 3;

/** By file, because a video that starts over keeps its file and gets another id. */
const stills = new Map<string, Promise<VideoThumbnail | null>>();
const tries = new Map<string, number>();

/** Reads it each time. For an edit that can still change, where `readOwnStill` would keep the first one. */
export const readStill = ({ uri, edit }: Pick<PostView, 'uri' | 'edit'>): Promise<VideoThumbnail | null> =>
  openForStill(uri, async (player) => {
    const [still] = await player.generateThumbnailsAsync([coverTime(edit) / 1000], {
      maxWidth: LONGEST_SIDE,
      maxHeight: LONGEST_SIDE,
    });
    return still ?? null;
  });

/** The picture climbers will see, read from the file on this phone. Null when it can't be read. */
export function readOwnStill(post: Pick<PostView, 'uri' | 'edit'>): Promise<VideoThumbnail | null> {
  if (!post.uri) {
    // One that can't be posted because its file is gone.
    return Promise.resolve(null);
  }
  const known = stills.get(post.uri);
  if (known) {
    return known;
  }
  const tried = (tries.get(post.uri) ?? 0) + 1;
  tries.set(post.uri, tried);
  const still = readStill(post).catch(() => {
    // The card shows a camera instead, and may ask again.
    if (tried < MOST_TRIES) {
      stills.delete(post.uri);
    }
    return null;
  });
  stills.set(post.uri, still);
  const [oldest] = stills.keys();
  if (stills.size > MOST_KEPT && oldest !== undefined) {
    stills.delete(oldest);
  }
  return still;
}
