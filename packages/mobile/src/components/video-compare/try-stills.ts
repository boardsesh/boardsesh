import type { ImageProps } from 'expo-image';
import type { VideoPlayer } from 'expo-video';
import { SIDES, type Side } from '@boardsesh/video-compare';

/** A picture of each try. One that could not be read in time is left out. */
export type TryStills = Partial<Record<Side, ImageProps['source']>>;

/** Half of the page is at most this wide or high in pixels on a phone. */
const LONGEST_PIXELS = 1080;
/** The climber has tapped Share and waits. */
const GIVE_UP_MS = 800;

/**
 * What both players show now, as pictures. While a video is made of the two, the players are gone and nothing else may
 * open the files, so this comes before that. It never fails, and never takes long.
 */
export async function takeTryStills(
  players: Record<Side, Pick<VideoPlayer, 'currentTime' | 'generateThumbnailsAsync'>>,
): Promise<TryStills> {
  const stills: TryStills = {};
  const take = async (side: Side) => {
    const player = players[side];
    const [still] = await player.generateThumbnailsAsync([player.currentTime], {
      maxWidth: LONGEST_PIXELS,
      maxHeight: LONGEST_PIXELS,
    });
    if (still) {
      stills[side] = still;
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(SIDES.map(take)),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, GIVE_UP_MS);
    }),
  ]);
  clearTimeout(timer);
  // A late one doesn't count: this is what the page starts with.
  return { ...stills };
}
