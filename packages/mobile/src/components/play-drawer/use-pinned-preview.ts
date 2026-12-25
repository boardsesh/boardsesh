import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react';
import type { ClimbQueueItem } from '@boardsesh/queue';
import type { Climb } from '@boardsesh/shared-schema';
import { boardAtClimbAngle } from '../../lib/boards/board-angle-rule';
import { resolveClimbRenderBoard } from '../../lib/boards/climb-render-board';
import { useClimb } from '../../lib/graphql/hooks';
import type { BoardConfig } from './play-drawer-types';
import { previewNeedsAngleReanchor, reanchorPreviewAtAngle } from './preview-angle-anchor';
import { usePreviewRegrade } from './use-preview-regrade';

/**
 * A preview that follows its climbs' angles shows each at its own, but what goes
 * into a queue stays what it was before the rule: the climb at the angle the
 * preview was opened at, with that angle's grade once it is read. This is that
 * item. Null while the board doesn't follow its climbs: the item on screen is
 * the one to queue.
 */
export function useItemAsQueued(item: ClimbQueueItem | null, board: BoardConfig | null): ClimbQueueItem | null {
  const openedOn = useMemo(
    () =>
      item && board?.angleFollowsClimb
        ? (resolveClimbRenderBoard(item.climb, boardAtClimbAngle(board, null))?.boardConfig ?? null)
        : null,
    [item, board],
  );
  const needsGrade = item && openedOn && previewNeedsAngleReanchor(item, openedOn.angle);
  const { data } = useClimb(
    needsGrade
      ? {
          boardName: openedOn.boardName,
          layoutId: openedOn.layoutId,
          sizeId: openedOn.sizeId,
          setIds: openedOn.setIds,
          angle: openedOn.angle,
          climbUuid: item.climb.uuid,
        }
      : null,
  );
  return useMemo(() => (openedOn ? reanchorPreviewAtAngle(item, openedOn.angle, data) : null), [item, openedOn, data]);
}

/**
 * The player's pinned preview, kept in step with the angle it is drawn at
 * (`usePreviewRegrade`), and the climb its Play next and Add to queue take.
 *
 * When the preview's board stops following its climbs (they can go up on a wall
 * now, or the climber picked an angle), the pinned item becomes the queued one,
 * so what is put up from then on is what it always was.
 */
export function usePinnedPreview(
  item: ClimbQueueItem | null,
  openedOn: BoardConfig,
  drawnOn: BoardConfig,
  setItem: Dispatch<SetStateAction<ClimbQueueItem | null>>,
): { regrading: boolean; queuedClimb: Climb | null } {
  const queued = useItemAsQueued(item, openedOn);
  const lastQueued = useRef<ClimbQueueItem | null>(null);
  useEffect(() => {
    const previous = lastQueued.current;
    lastQueued.current = queued;
    if (previous && !openedOn.angleFollowsClimb) {
      setItem((current) => (current?.uuid === previous.uuid ? previous : current));
    }
  }, [queued, openedOn.angleFollowsClimb, setItem]);
  const regrading = usePreviewRegrade(item, drawnOn, setItem);
  return { regrading, queuedClimb: queued?.climb ?? null };
}
