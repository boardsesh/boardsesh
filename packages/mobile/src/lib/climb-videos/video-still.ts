import type { VideoPlayer } from 'expo-video';
import { limitReadAhead } from '../video-read-ahead';

const GIVE_UP_MS = 10_000;

/** Opens a video on this phone only to read from it, without a screen for it, and closes it again. */
export async function openForStill<Found>(
  uri: string,
  use: (player: VideoPlayer) => Promise<Found>,
  signal?: AbortSignal,
): Promise<Found> {
  // Only here: an app from before the video player has no such module, and never gets a video to show.
  const { createVideoPlayer } = await import('expo-video');
  if (signal?.aborted) {
    throw new Error('Cancelled video read');
  }
  const player = createVideoPlayer(uri);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listener: { remove: () => void } | undefined;
  let cancel: (() => void) | undefined;
  try {
    limitReadAhead(player, uri);
    // iOS loads in the background, and has no frames before that is done.
    await new Promise<void>((resolve, reject) => {
      const look = (status: string) => {
        if (status === 'readyToPlay') {
          resolve();
        } else if (status === 'error') {
          reject(new Error('The video can not be read'));
        }
      };
      cancel = () => reject(new Error('Cancelled video read'));
      signal?.addEventListener('abort', cancel);
      timer = setTimeout(() => reject(new Error('The video did not load in time')), GIVE_UP_MS);
      listener = player.addListener('statusChange', ({ status }) => look(status));
      look(player.status);
    });
    // Once a native frame read begins, let it finish before releasing the player.
    if (signal?.aborted) {
      throw new Error('Cancelled video read');
    }
    return await use(player);
  } finally {
    if (cancel) {
      signal?.removeEventListener('abort', cancel);
    }
    clearTimeout(timer);
    listener?.remove();
    player.release();
  }
}
