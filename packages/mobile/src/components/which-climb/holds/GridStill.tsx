import { Image } from 'expo-image';
import type { Fit } from '../../../lib/which-climb/board-line-up';
import type { VideoGridFrame } from '../../../lib/which-climb/video-grid-frame';

/** A native thumbnail may fill its container before applying contentFit. Size that
 * container to the grid, including the letterbox offsets, so it cannot crop. */
export function GridStill({ frame, fit }: { frame: VideoGridFrame; fit: Fit }) {
  return (
    <Image
      source={frame.still}
      style={{
        position: 'absolute',
        top: fit.top,
        left: fit.left,
        width: fit.scale,
        height: fit.scale * (frame.height / frame.width),
      }}
      contentFit="contain"
      cachePolicy="none"
      accessible={false}
    />
  );
}
