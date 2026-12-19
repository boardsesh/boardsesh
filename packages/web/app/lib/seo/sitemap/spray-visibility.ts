import { boardGymListedCondition } from '@boardsesh/db/queries';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { boardClimbs, sprayWalls, userBoards } from '@/app/lib/db/schema';

export function listedSprayClimb() {
  return and(
    eq(boardClimbs.boardType, 'spray'),
    eq(boardClimbs.layoutId, sprayWalls.layoutId),
    eq(boardClimbs.isListed, true),
    eq(boardClimbs.isDraft, false),
    eq(boardClimbs.isHidden, false),
  );
}

export function discoverableSprayWall() {
  return and(
    eq(userBoards.boardType, 'spray'),
    eq(userBoards.isPublic, true),
    eq(userBoards.isUnlisted, false),
    boardGymListedCondition(userBoards.gymId),
    isNotNull(userBoards.slug),
    // `IS NULL`, not a boolean column: both tables soft-delete, so the rows
    // of a deleted wall are still here to be selected.
    isNull(userBoards.deletedAt),
    isNull(sprayWalls.deletedAt),
    isNotNull(sprayWalls.currentVersionId),
    // An admin-hidden wall reads as private to everybody but its owner, and a
    // crawler is never the owner (SW-17).
    isNull(sprayWalls.hiddenAt),
    // A wall replaced by a reset is read-only and out of every listing; its
    // successor is the page worth crawling.
    isNull(sprayWalls.archivedAt),
  );
}
