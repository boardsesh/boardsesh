import type { VideoThumbnail } from 'expo-video';
import { coverTime } from '@boardsesh/video-edit';
import type { PostView } from '../video-post/post-views';

const LONGEST_SIDE = 480;
const GIVE_UP_MS = 10_000;
/** More than anyone has on its way at once. */
const MOST_KEPT = 12;
/** The first can come while the file is still being copied. */
const MOST_TRIES = 3;

/** By file, because a video that starts over keeps its file and gets another id. */
const stills = new Map<string, Promise<VideoThumbnail | null>>();
const tries = new Map<string, number>();

async function read({ uri, edit }: Pick<PostView, 'uri' | 'edit'>): Promise<VideoThumbnail | null> {
  // Only here: an app from before the video player has no such module, and never gets a video to show.
  const { createVideoPlayer } = await import('expo-video');
  const player = createVideoPlayer(uri);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listener: { remove: () => void } | undefined;
  try {
    // iOS loads in the background, and has no frames before that is done.
    await new Promise<void>((resolve, reject) => {
      const look = (status: string) => {
        if (status === 'readyToPlay') {
          resolve();
        } else if (status === 'error') {
          reject(new Error('The video can not be read'));
        }
      };
      timer = setTimeout(() => reject(new Error('The video did not load in time')), GIVE_UP_MS);
      listener = player.addListener('statusChange', ({ status }) => look(status));
      look(player.status);
    });
    const [still] = await player.generateThumbnailsAsync([coverTime(edit) / 1000], {
      maxWidth: LONGEST_SIDE,
      maxHeight: LONGEST_SIDE,
    });
    return still ?? null;
  } finally {
    clearTimeout(timer);
    listener?.remove();
    player.release();
  }
}

/** The picture climbers will see, read from the file on this phone. Null when it can't be read. */
export function readOwnStill(post: Pick<PostView, 'uri' | 'edit'>): Promise<VideoThumbnail | null> {
  const known = stills.get(post.uri);
  if (known) {
    return known;
  }
  const tried = (tries.get(post.uri) ?? 0) + 1;
  tries.set(post.uri, tried);
  const still = read(post).catch(() => {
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
