import { and, eq, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { boardBetaLinks, boardseshTicks, hostedBetaVideos } from '@boardsesh/db/schema';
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

/**
 * Cheap superset for unscoped Home. All candidates still have to pass
 * discoveryTickCondition and session access before grouping or pagination.
 * Keep the uncorrelated id sets out of per-tick permission checks.
 */
function possibleDiscoveryTick(viewer: string | null, alias: 't' | 'head'): SQL {
  const row = sql.identifier(alias);
  return sql`(${row}.comment <> '' OR ${
    viewer
      ? sql`${row}.user_id = ${viewer} OR ${row}.user_id IN
    (SELECT following_id FROM user_follows WHERE follower_id = ${viewer}) OR`
      : sql``
  }
    ${row}.uuid IN (SELECT tick_uuid FROM ${boardBetaLinks} WHERE tick_uuid IS NOT NULL AND is_listed IS TRUE)
    OR ${row}.uuid IN (SELECT tick_uuid FROM ${hostedBetaVideos} WHERE tick_uuid IS NOT NULL))`;
}

/**
 * Walk the time index until the page is full. Only the newest eligible tick
 * for each session can represent it. An inaccessible newer tick neither
 * displaces the card nor changes its position. All other visible ticks from
 * the selected sessions still count toward the totals in session_base.
 */
export function homeSessionPage(viewer: string | null, visible: SQL, offset: number, limit: number) {
  const filter = sql`AND CASE WHEN ${possibleDiscoveryTick(viewer, 't')} THEN ${visible} ELSE false END`;
  const page = sql`eligible_sessions AS MATERIALIZED (
    SELECT head.session_id FROM boardsesh_ticks head
    WHERE head.session_id IS NOT NULL AND CASE WHEN ${possibleDiscoveryTick(viewer, 'head')}
      THEN head.id = (
        SELECT t.id FROM boardsesh_ticks t
        WHERE t.session_id = head.session_id ${filter}
        ORDER BY t.climbed_at DESC, t.id DESC LIMIT 1
      ) ELSE false END
    ORDER BY head.climbed_at DESC, head.session_id COLLATE "C" DESC
    OFFSET ${offset} LIMIT ${limit + 1}
  ),`;
  return { filter, page };
}
