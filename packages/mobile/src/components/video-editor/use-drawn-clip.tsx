import { useCallback, type ReactNode } from 'react';
import type { VideoEdit } from '@boardsesh/video-edit';
import { drawClip } from '../../lib/video-edit/draw-clip';
import type { DrawClip } from '../video-post/use-reel-clip';
import type { VideoPostTarget } from '../video-post/video-post-target';
import { useStickerClimb } from './sticker-climb';
import { useStickerSheet } from './use-sticker-sheet';

type DrawnClip = {
  target: VideoPostTarget;
  /** Only its stickers matter here: what to cut comes with each `draw`. */
  edit: Pick<VideoEdit, 'layers'>;
  aspect: number;
  generation: number;
  /** Nothing is laid out for a video that goes along as it is. */
  isDrawn: boolean;
};

const NOTHING_ON_IT = { layers: [] };

/** Makes the copy for Instagram with everything from the editor on it. `sheet` has to be on the screen for that. */
export function useDrawnClip({ target, edit, aspect, generation, isDrawn }: DrawnClip): {
  draw: DrawClip | null;
  sheet: ReactNode;
} {
  const climb = useStickerClimb(target);
  const { sheet, waitForStickers } = useStickerSheet(isDrawn ? edit : NOTHING_ON_IT, climb);
  const draw = useCallback<DrawClip>(
    (sourceUri, fitting, { signal, onProgress }) =>
      drawClip({ sourceUri, edit: fitting, aspect, generation, waitForStickers, signal, onProgress }),
    [aspect, generation, waitForStickers],
  );
  return isDrawn ? { draw, sheet } : { draw: null, sheet: null };
}
