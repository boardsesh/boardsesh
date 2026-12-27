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
};

/** Makes the copy for Instagram with everything from the editor on it. `sheet` has to be on the screen for that. */
export function useDrawnClip({ target, edit, aspect, generation }: DrawnClip): {
  draw: DrawClip;
  sheet: ReactNode;
} {
  const climb = useStickerClimb(target);
  const { sheet, waitForStickers } = useStickerSheet(edit, climb);
  const draw = useCallback<DrawClip>(
    (sourceUri, fitting, { signal, onProgress }) =>
      drawClip({ sourceUri, edit: fitting, aspect, generation, waitForStickers, signal, onProgress }),
    [aspect, generation, waitForStickers],
  );
  return { draw, sheet };
}
