import { useClimb } from '../../lib/graphql/hooks';
import { isOutOfTheLists, type VideoPostTarget } from './video-post-target';

/**
 * Whether the climb is a draft or was hidden. A log of it doesn't say, so then the climb itself is looked up.
 * Null until somebody knows.
 */
export function useIsHidden({
  climb,
  board,
  isHidden,
}: Pick<VideoPostTarget, 'climb' | 'board' | 'isHidden'>): boolean | null {
  const { data: found } = useClimb(isHidden === null && board ? { ...board, climbUuid: climb.uuid } : null);
  return isHidden ?? (found ? isOutOfTheLists(found) : null);
}
