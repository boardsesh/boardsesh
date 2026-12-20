import { and, eq, inArray } from 'drizzle-orm';
import { boardClimbs } from '@boardsesh/db/schema';
import { ownedOrPublicClimbCondition, sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import type { ClimbQueueItem } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { hiddenQueueClimb } from '../../../services/board-session-privacy';

/**
 * A party can move walls and carry old climbs or private drafts with it.
 * Check one batch before deriving LEDs, thumbnails or navigation. Preserve
 * queue positions for the hardware buttons, never the hidden climb's id.
 */
export async function projectControllerItems(
  controller: { boardName: string; layoutId: number; ownerId: string },
  items: readonly ClimbQueueItem[],
): Promise<ClimbQueueItem[]> {
  if (!items.length) {
    return [];
  }
  const rows = await db
    .select({ uuid: boardClimbs.uuid })
    .from(boardClimbs)
    .where(
      and(
        inArray(boardClimbs.uuid, [...new Set(items.map(({ climb }) => climb.uuid))]),
        eq(boardClimbs.boardType, controller.boardName),
        eq(boardClimbs.layoutId, controller.layoutId),
        ownedOrPublicClimbCondition(boardClimbs, controller.ownerId),
        sprayClimbVisibilityCondition(boardClimbs, controller.ownerId),
      ),
    );
  const readable = new Set(rows.map(({ uuid }) => uuid));
  return items.map(({ uuid, climb }) => {
    if (readable.has(climb.uuid)) {
      return { uuid, climb };
    }
    // The mobile editor can reuse the climb id as the queue id.
    return { uuid: uuid === climb.uuid ? '' : uuid, climb: hiddenQueueClimb('', 0) };
  });
}
