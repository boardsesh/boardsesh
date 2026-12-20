import { useEffect, type Dispatch, type SetStateAction } from 'react';
import type { ClimbQueueItem } from '@boardsesh/queue';
import { useClimb } from '../../lib/graphql/hooks';
import type { BoardConfig } from './play-drawer-types';
import { previewNeedsAngleReanchor, reanchorPreviewAtAngle } from './preview-angle-anchor';

// Re-anchor the pinned item without changing its navigation UUID. A shared
// preview already displays the new angle, so wait to commit its grade until
// the read settles. Offline, failed and genuinely ungraded climbs stay usable.
export function usePreviewRegrade(
  item: ClimbQueueItem | null,
  board: BoardConfig,
  setItem: Dispatch<SetStateAction<ClimbQueueItem | null>>,
): boolean {
  const { boardName, layoutId, sizeId, setIds, angle } = board;
  const needsGrade = item && previewNeedsAngleReanchor(item, angle);
  const { data, isLoading } = useClimb(
    needsGrade ? { boardName, layoutId, sizeId, setIds, angle, climbUuid: item.climb.uuid } : null,
  );
  useEffect(() => {
    if (data) {
      setItem((current) => reanchorPreviewAtAngle(current, angle, data));
    }
  }, [data, angle, setItem]);
  return !!needsGrade && (isLoading || (data?.uuid === item.climb.uuid && data.angle === angle));
}
