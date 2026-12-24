import { useCallback, useMemo } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { videoPostTarget } from '../video-post/video-post-target';
import { useVideoPosting } from '../video-post/video-posting';

/**
 * The phone's picker for a climb's menu, which knows the climb and its board only once it is tapped. Null
 * for whoever can't post a video here: their menu opens the sheet it always opened.
 */
export function usePickVideoFor(): ((climb: Climb, board: BoardConfig) => void) | null {
  const pick = useVideoPosting()?.pick;
  return useMemo(
    () => (pick ? (climb, board) => pick(videoPostTarget(climb, board, climb.mirrored === true)) : null),
    [pick],
  );
}

export type AddVideo = { press: () => void; isPicking: boolean };

/** Straight to the phone's picker for a video of this climb. Null for whoever can't post one here. */
export function useAddVideo(
  climb: Climb,
  { boardName, layoutId, sizeId, setIds, angle }: BoardConfig,
  isMirrored: boolean,
): AddVideo | null {
  const posting = useVideoPosting();
  const pick = posting?.pick;
  const press = useCallback(
    () => pick?.(videoPostTarget(climb, { boardName, layoutId, sizeId, setIds, angle }, isMirrored)),
    [pick, climb, boardName, layoutId, sizeId, setIds, angle, isMirrored],
  );
  const isPicking = posting?.picking === true;
  const canPost = posting !== null;
  return useMemo(() => (canPost ? { press, isPicking } : null), [canPost, press, isPicking]);
}
