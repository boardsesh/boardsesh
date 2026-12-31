import { and, eq, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { boardseshTicks } from '@boardsesh/db/schema';
import { approvedFollowerCondition, userActivityVisibilityCondition } from '@boardsesh/db/queries';
import { watchingForEveryone } from '../../../services/hosted-beta/switches';
import { tickPrivacyCondition } from './activity-privacy';
import { publicBetaOnTick } from './beta-privacy';

/** A feed is wider than a logbook. A reply never counts as an author's note. */
export async function discoveryTickCondition(
  viewer: string | null | undefined,
  tick: {
    uuid: SQLWrapper;
    userId: SQLWrapper;
    boardType: SQLWrapper;
    climbUuid: SQLWrapper;
    comment: SQLWrapper;
  } = boardseshTicks,
  sessionCard?: { openSession: SQL },
) {
  return and(
    userActivityVisibilityCondition(tick.userId, viewer),
    tickPrivacyCondition(viewer, tick, false, sessionCard),
    or(
      viewer ? eq(tick.userId, viewer) : undefined,
      approvedFollowerCondition(tick.userId, viewer),
      sql`${tick.comment} ~ '\\S'`,
      publicBetaOnTick(tick, viewer, (await watchingForEveryone()) === 'open'),
    ),
  )!;
}
