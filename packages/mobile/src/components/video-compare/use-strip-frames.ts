import { useEffect, useState } from 'react';
import { PixelRatio } from 'react-native';
import type { VideoPlayer, VideoThumbnail } from 'expo-video';

/** Stills spread evenly over a video, arriving one by one. */
export function useStripFrames(player: VideoPlayer, seconds: number, count: number, height: number): VideoThumbnail[] {
  const [frames, setFrames] = useState<VideoThumbnail[]>([]);
  useEffect(() => {
    let current = true;
    const size = Math.round(PixelRatio.getPixelSizeForLayoutSize(height));
    const load = async () => {
      setFrames([]);
      for (let index = 0; index < count && current; index += 1) {
        const [frame] = await player.generateThumbnailsAsync([((index + 0.5) / count) * seconds], {
          maxWidth: size * 2,
          maxHeight: size,
        });
        if (current && frame) {
          setFrames((known) => [...known, frame]);
        }
      }
    };
    // The strip still moves through the video without its pictures.
    load().catch(() => {});
    return () => {
      current = false;
    };
  }, [player, seconds, count, height]);
  return frames;
}
