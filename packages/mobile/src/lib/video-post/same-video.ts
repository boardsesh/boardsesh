import { sameLinkedSource } from '../attempts/link-version';
import type { Attempt } from '../attempts/types';
import { realClimbName } from '../climb-name';

/** A repaired link can point at a different video with the same version metadata. */
export const isSameFile = (before: Attempt, after: Attempt) =>
  before.link ? sameLinkedSource(before, after) : !after.link && before.bytes === after.bytes;

/** Another climb, trim or file is another video. What they approved has its crop with it. */
export function sameVideo(before: Attempt, after: Attempt) {
  return (
    before.id === after.id &&
    before.boardName === after.boardName &&
    before.climbUuid === after.climbUuid &&
    // A name that was missing can be found while they look at it.
    (!realClimbName(before.climbName) || before.climbName === after.climbName) &&
    before.layoutId === after.layoutId &&
    before.recordedAt === after.recordedAt &&
    isSameFile(before, after) &&
    before.durationMs === after.durationMs &&
    before.startMs === after.startMs &&
    before.endMs === after.endMs &&
    before.coverMs === after.coverMs &&
    before.width === after.width &&
    before.height === after.height
  );
}
