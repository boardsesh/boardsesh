import { and, eq, isNull, ne, or } from 'drizzle-orm';
import { resourceGrants, userBoards } from '@boardsesh/db/schema';
import { resourceAccessCondition } from '@boardsesh/db/queries';
import { db } from '../../../db/client';

// The grant key includes the resource kind. A session invitation never
// doubles as permission to monitor its board.
function controllerBoardGrant(ownerId: string) {
  return and(eq(resourceGrants.kind, 'board'), eq(resourceGrants.userId, ownerId));
}

// An approved grant can outlive a change to Only me. Require both a direct
// share and a current policy that still honors it, including in the picker.
function approvedControllerShare(ownerId: string) {
  return and(
    eq(resourceGrants.status, 'approved'),
    resourceAccessCondition('board', resourceGrants.resourceId, ownerId, { allowUnlistedLink: false }),
  );
}

// Start from the owner and grant indexes so the picker need not scan every
// board in the catalogue. The outer IN already deduplicates the two sources.
export function controllerPickerUuids(ownerId: string) {
  const owned = db
    .select({ uuid: userBoards.uuid })
    .from(userBoards)
    .where(and(eq(userBoards.ownerId, ownerId), isNull(userBoards.deletedAt)));
  const shared = db
    .select({ uuid: resourceGrants.resourceId })
    .from(resourceGrants)
    .where(and(controllerBoardGrant(ownerId), approvedControllerShare(ownerId)));
  return owned.unionAll(shared);
}

/**
 * On another account's board, use the key owner's identity only for an
 * approved share. Public monitoring gets signed-out content. A UUID, follow,
 * gym role or live session by itself grants no device access.
 */
export async function nonOwnerBoardReader(uuid: string, ownerId: string): Promise<string | null | undefined> {
  const [board] = await db
    .select({ status: resourceGrants.status })
    .from(userBoards)
    .leftJoin(resourceGrants, and(controllerBoardGrant(ownerId), eq(resourceGrants.resourceId, userBoards.uuid)))
    .where(
      and(
        eq(userBoards.uuid, uuid),
        isNull(userBoards.deletedAt),
        or(
          approvedControllerShare(ownerId),
          and(
            or(isNull(resourceGrants.status), ne(resourceGrants.status, 'revoked')),
            resourceAccessCondition('board', userBoards.uuid, null, { allowUnlistedLink: false }),
          ),
        ),
      ),
    )
    .limit(1);
  if (!board) {
    return null;
  }
  return board.status === 'approved' ? ownerId : undefined;
}
