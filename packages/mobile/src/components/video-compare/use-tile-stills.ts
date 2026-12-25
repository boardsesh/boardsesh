import { fileTime } from './player-trim';
import { useEffect, useState } from 'react';
import { PixelRatio } from 'react-native';
import type { VideoPlayer, VideoThumbnail } from 'expo-video';

type Stills = ReadonlyMap<number, VideoThumbnail>;
const NONE: Stills = new Map();
/** Kept as long as the player, so lining up again doesn't read them again. */
const kept = new WeakMap<VideoPlayer, Stills>();

/** One frame that can't be read says little about the next. This many in a row do. */
const GIVES_UP_AFTER = 3;

type TileStills = {
  player: VideoPlayer;
  count: number;
  /** How much of the video one tile stands for. */
  tileSeconds: number;
  /** The last moment there is a frame. The middle of the last tile can be past it. */
  last: number;
  height: number;
  /** The tile under the line. */
  middle: number;
  /** How many tiles to read on either side of it. */
  reach: number;
  /** Reading a still and showing a frame want the same decoder. */
  paused: boolean;
};

/** A still for every tile around the line, the nearest first, arriving one by one. */
export function useTileStills({ player, count, tileSeconds, last, height, middle, reach, paused }: TileStills): Stills {
  // A new map for every still. One that changes in place looks the same to what draws it.
  const [read, setRead] = useState({ player, stills: kept.get(player) ?? NONE });
  useEffect(() => {
    if (paused) {
      return;
    }
    let current = true;
    const size = Math.round(PixelRatio.getPixelSizeForLayoutSize(height));
    const keep = (index: number, still: VideoThumbnail) => {
      // A long video would otherwise fill the memory one drag after the other.
      const near = [...(kept.get(player) ?? NONE)].filter(([other]) => Math.abs(other - middle) <= 2 * reach);
      const stills = new Map([...near, [index, still]]);
      kept.set(player, stills);
      setRead({ player, stills });
    };
    const load = async () => {
      let failures = 0;
      for (let step = 0; step <= 2 * reach && current && failures < GIVES_UP_AFTER; step += 1) {
        // 0, 1, -1, 2, -2 and so on.
        const index = middle + (step % 2 === 0 ? -step / 2 : (step + 1) / 2);
        if (index < 0 || index >= count || kept.get(player)?.has(index)) {
          continue;
        }
        const [still] = await player
          .generateThumbnailsAsync([fileTime(player, Math.min(last, (index + 0.5) * tileSeconds))], {
            maxWidth: size * 2,
            maxHeight: size,
          })
          .catch(() => []);
        failures = still ? 0 : failures + 1;
        // Also when the line has moved on since: it is there now.
        if (still) {
          keep(index, still);
        }
      }
    };
    // The strip still moves through the video without its pictures.
    void load();
    return () => {
      current = false;
    };
  }, [player, count, tileSeconds, last, height, middle, reach, paused]);
  return read.player === player ? read.stills : (kept.get(player) ?? NONE);
}
