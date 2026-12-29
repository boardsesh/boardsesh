import type { ImageProps } from 'expo-image';
import type { VideoPlayer } from 'expo-video';
import { useCallback, useEffect, useRef } from 'react';
import { SIDES, type Side } from '@boardsesh/video-compare';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { fileTime } from './player-trim';

/** A picture of each try. One that could not be read is left out. */
export type TryStills = Partial<Record<Side, ImageProps['source']>>;

/** Half of the page is at most this wide or high in pixels on a phone. */
const LONGEST_PIXELS = 1080;

type Players = Record<Side, Pick<VideoPlayer, 'generateThumbnailsAsync'>>;
type Lengths = Record<Side, { seconds: number }>;

/** The middle of each try, as pictures. It never fails. */
export async function takeTryStills(players: Players, videos: Lengths): Promise<TryStills> {
  const stills: TryStills = {};
  const take = async (side: Side) => {
    const player = players[side];
    const [still] = await player.generateThumbnailsAsync([fileTime(player, videos[side].seconds / 2)], {
      maxWidth: LONGEST_PIXELS,
      maxHeight: LONGEST_PIXELS,
    });
    if (still) {
      stills[side] = still;
    }
  };
  await Promise.allSettled(SIDES.map(take));
  return stills;
}

/**
 * Reads the pictures as soon as both players are ready, once. Not at the tap on Share: the players are gone then, and
 * the phone needs its decoders for the video that is made. Returns what gives them, or nothing when there are none.
 */
export function useTryStills(players: Players, videos: Lengths, ready: boolean): () => Promise<TryStills> | undefined {
  const taken = useRef<{ players: Players; stills: Promise<TryStills> } | null>(null);
  useEffect(() => {
    if (ready && isLongTasksOn() && taken.current?.players !== players) {
      taken.current = { players, stills: takeTryStills(players, videos) };
    }
  }, [players, videos, ready]);
  return useCallback(() => taken.current?.stills, []);
}
