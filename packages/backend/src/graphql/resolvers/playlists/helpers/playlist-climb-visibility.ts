import { not, type SQL } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import {
  climbDraftVisibilityCondition,
  sprayClimbVisibilityCondition,
  unavailableCatalogClimbCondition,
} from '@boardsesh/db/queries';

/**
 * Which of a playlist's climbs the viewer may read, as conditions on the
 * `board_climbs` row joined to `playlist_climbs` (unaliased: the withdrawn-climb rule
 * names `board_climbs.` itself). A playlist anyone can open must not lend its
 * own visibility to a climb it holds, so every read of a playlist's climbs
 * applies all three: `playlistClimbs` (both board modes and its views) and the
 * cover art (`coverClimbs`).
 *
 * Pass null for an anonymous reader: only what anyone may read passes then.
 */
export function playlistClimbVisibilityConditions(viewerUserId: string | null | undefined): SQL[] {
  const climbs = dbSchema.boardClimbs;
  return [
    // A catalogue climb its supplier withdrew, or one on an unreleased Quantum model.
    not(unavailableCatalogClimbCondition()),
    // The draft rule: a draft's visibility is its owner's alone. A published
    // climb shows whoever set it, unlisted included.
    climbDraftVisibilityCondition(
      { boardType: climbs.boardType, userId: climbs.userId, isDraft: climbs.isDraft },
      viewerUserId,
    ),
    // A PUBLIC playlist would otherwise substitute its own visibility for the
    // wall's: add a private spray wall's climb to one and anybody who can open
    // the playlist reads its name and frames.
    sprayClimbVisibilityCondition({ boardType: climbs.boardType, layoutId: climbs.layoutId }, viewerUserId),
  ];
}
