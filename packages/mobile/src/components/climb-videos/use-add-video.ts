import { useMemo } from 'react';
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

/** Opens the phone's picker for a video of this climb. Null for whoever can't post one here. */
export function useAddVideo(
  climb: Climb,
  { boardName, layoutId, sizeId, setIds, angle }: BoardConfig,
  isMirrored: boolean,
): (() => void) | null {
  const pick = useVideoPosting()?.pick;
  return useMemo(
    () =>
      pick ? () => pick(videoPostTarget(climb, { boardName, layoutId, sizeId, setIds, angle }, isMirrored)) : null,
    [pick, climb, boardName, layoutId, sizeId, setIds, angle, isMirrored],
  );
}
