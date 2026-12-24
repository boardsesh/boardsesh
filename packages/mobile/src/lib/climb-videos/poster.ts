import type { ImageProps } from 'expo-image';

/**
 * The picture of a video from the server. Known by the video and not by its address, which is signed
 * anew every hour, so the player shows the one its card already has. Never on the disk.
 */
export const posterOf = (id: string, posterUrl: string): Pick<ImageProps, 'source' | 'cachePolicy'> => ({
  source: { uri: posterUrl, cacheKey: `climb-video-${id}` },
  cachePolicy: 'memory',
});
