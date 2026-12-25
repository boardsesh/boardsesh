import {
  isSameOther,
  type ComparedClimb,
  type ComparedWith,
  type Comparison,
} from '../../lib/video-compare/comparison';
import { savedComparisons } from './use-comparisons';

/** The newest pair of the climber's own try and this other video, if both are still on the phone. */
export async function findSaved(
  owner: string,
  { boardName, uuid }: Pick<ComparedClimb, 'boardName' | 'uuid'>,
  other: ComparedWith,
): Promise<Comparison | null> {
  const saved = await savedComparisons(owner).catch(() => []);
  const found = saved.find(
    ({ comparison, playable }) =>
      playable &&
      isSameOther(comparison.other, other) &&
      comparison.climb.uuid === uuid &&
      comparison.climb.boardName === boardName,
  );
  return found?.comparison ?? null;
}
