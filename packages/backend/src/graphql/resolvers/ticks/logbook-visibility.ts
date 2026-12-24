import { and, eq, isNotNull, ne, or, type SQL } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { notAuroraTwinDuplicate, sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import { boardIdentityVisibleCondition, climbDraftVisibilityCondition } from '../../../services/privacy';
import { tickPrivacyCondition } from '../shared/activity-privacy';
import { sprayTickClimbExistsCondition } from '../shared/spray-tick-visibility';

// What a reader of ONE climber's logbook may show, for readers that select from
// `boardsesh_ticks` and LEFT JOIN `board_climbs` on the canonical climb uuid:
// `userTicks` and `profileSummary`. Both apply the same two halves from here,
// so the Profile summary can never count a tick the logbook beside it hides.

/**
 * Whether a tick row may show its climb: published, the viewer's own draft, or a
 * climb its setter hid again after it was public, on the viewer's OWN tick. A
 * climber who logged a climb keeps it in their logbook when the setter hides it;
 * nobody else sees the hidden climb through somebody else's logbook.
 */
export function logbookClimbVisibleCondition(viewerUserId: string | null): SQL {
  const draftVisible = climbDraftVisibilityCondition(
    {
      boardType: dbSchema.boardClimbs.boardType,
      isDraft: dbSchema.boardClimbs.isDraft,
      userId: dbSchema.boardClimbs.userId,
    },
    viewerUserId,
  );
  if (!viewerUserId) {
    return draftVisible;
  }
  return or(
    draftVisible,
    and(isNotNull(dbSchema.boardClimbs.publishedAt), eq(dbSchema.boardseshTicks.userId, viewerUserId)),
  )!;
}

/**
 * The visibility half of the `board_climbs` LEFT JOIN: a published climb is
 * readable whoever set it, a draft by its owner alone, a climb hidden again by
 * whoever logged it (`logbookClimbVisibleCondition`), and a spray climb only on
 * a wall the viewer may see. A climb that fails it joins as NULL, so the row
 * keeps the tick but shows no climb name, layout or frames.
 */
export function logbookClimbJoinVisibility(viewerUserId: string | null): SQL {
  return and(
    logbookClimbVisibleCondition(viewerUserId),
    sprayClimbVisibilityCondition(
      { boardType: dbSchema.boardClimbs.boardType, layoutId: dbSchema.boardClimbs.layoutId },
      viewerUserId,
    ),
  )!;
}

/**
 * The row filters over one climber's ticks. Pass null for an anonymous reader,
 * never a hopeful id: these logbooks are read without signing in.
 */
export function logbookTickRowConditions(userId: string, viewerUserId: string | null): SQL[] {
  return [
    eq(dbSchema.boardseshTicks.userId, userId),
    // Aurora's own duplicate ascents count once (#3535). These readers feed the
    // Profile's send totals and grade charts, so a twin left in here inflates
    // every one of those numbers.
    notAuroraTwinDuplicate(dbSchema.boardseshTicks),
    // This is a stranger's logbook, read without signing in, and it carries the
    // climb uuid, the tick's own comment and the climb's layout id. A spray
    // climb is an ordinary `board_climbs` row, so without this a private wall's
    // send log was public. Column form because `board_climbs` is LEFT JOINed,
    // and `IS DISTINCT FROM` keeps a tick whose climb row is missing.
    sprayClimbVisibilityCondition(
      { boardType: dbSchema.boardClimbs.boardType, layoutId: dbSchema.boardClimbs.layoutId },
      viewerUserId,
    ),
    // That last part is right for the other boards ("Unknown Climb") and wrong
    // for spray, where a missing climb means a hard-deleted one: only the
    // climber who logged it keeps seeing the entry.
    sprayTickClimbExistsCondition(viewerUserId),
    tickPrivacyCondition(viewerUserId, dbSchema.boardseshTicks, true),
  ];
}

/** Restrict the name in the LEFT JOIN so a hidden board never hides a tick.
 * A spray tick may outlive its visible climb. Never name a missing layout. */
export function logbookBoardJoin(viewerUserId: string | null): SQL {
  const { boardseshTicks, boardClimbs, userBoards } = dbSchema;
  return and(
    eq(boardseshTicks.boardId, userBoards.id),
    or(ne(boardseshTicks.boardType, 'spray'), isNotNull(boardClimbs.layoutId)),
    boardIdentityVisibleCondition(boardseshTicks.boardId, viewerUserId, boardseshTicks.userId),
  )!;
}
