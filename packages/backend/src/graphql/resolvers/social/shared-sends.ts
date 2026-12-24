import { sql } from 'drizzle-orm';
import { executeRows } from '@boardsesh/db/client';
import { userActivityVisibilityCondition } from '@boardsesh/db/queries';
import { dbRead } from '../../../db/client';
import { logger } from '../../../utils/logger';
import { readThroughRedis } from '../../../utils/redis-read-through';
import { logSlowRead } from '../shared/slow-read-log';

/**
 * Who has sent the same climbs as one climber on one board: the "Climb like
 * you" ranking (docs/product/climb-logs.md).
 *
 * Counted once per climber and board and kept in Redis, never per climb page.
 * Ranking everyone on one popular climb live read 127,000 buffers for a climber
 * with 656 sends (replica, 2026-12-24); a climb page read against the cached
 * list adds none.
 */

/** Bump when a change alters what the list holds for an existing key. */
const CACHE_VERSION = 'v1';
/** Half a day. A new send moves the list by one, which nobody needs sooner. */
const TTL_SECONDS = 12 * 60 * 60;
/** Climbers kept per list. A climb page matches its own climbers against these. */
export const SHARED_SENDS_LIST_SIZE = 500;
/**
 * The newest sends compared. 1,000 covers all sends of 99 in 100 active
 * climbers. When that read runs out of time, the newest 100 are compared
 * instead, on pages the first try already pulled into memory.
 */
const SENDS_COMPARED = [1000, 100] as const;
const STATEMENT_TIMEOUT_MS = 5_000;
/** Lists built at once in this process, so a burst cannot take the pool. */
const MAX_CONCURRENT_BUILDS = 2;

type SharedSendsRow = { userId: string; sharedSends: number };

class SharedSendsBusyError extends Error {}

let builds = 0;

/**
 * Two climbers share a send when both logged a flash or send on the same climb
 * of this board, at any angle.
 *
 * The count never includes a log its author keeps to followers or to
 * themselves, and a private climber is only listed for people they let follow
 * them. The second check runs on the ranked list, not on every climber the
 * viewer shares a send with, so its lookups stay bounded.
 */
export function sharedSendsQuery(viewerUserId: string, boardType: string, sendsCompared: number) {
  return sql`
    WITH my_sends AS MATERIALIZED (
      SELECT climb_uuid
      FROM boardsesh_ticks
      WHERE user_id = ${viewerUserId} AND board_type = ${boardType} AND status IN ('flash', 'send')
      GROUP BY climb_uuid
      ORDER BY max(climbed_at) DESC
      LIMIT ${sendsCompared}
    ),
    ranked AS MATERIALIZED (
      SELECT other_tick.user_id, count(DISTINCT other_tick.climb_uuid)::int AS shared_sends
      FROM my_sends
      JOIN boardsesh_ticks other_tick
        ON other_tick.climb_uuid = my_sends.climb_uuid
        AND other_tick.board_type = ${boardType}
        AND other_tick.status IN ('flash', 'send')
      WHERE other_tick.user_id <> ${viewerUserId}
        AND NOT EXISTS (
          SELECT 1 FROM content_privacy tick_privacy
          WHERE tick_privacy.entity_type = 'tick'
            AND tick_privacy.entity_id = other_tick.uuid
            AND tick_privacy.audience <> 'public'
        )
      GROUP BY other_tick.user_id
      ORDER BY shared_sends DESC, other_tick.user_id
      LIMIT ${SHARED_SENDS_LIST_SIZE}
    )
    SELECT ranked.user_id AS "userId", ranked.shared_sends AS "sharedSends"
    FROM ranked
    WHERE ${userActivityVisibilityCondition(sql`ranked.user_id`, viewerUserId)}
    ORDER BY ranked.shared_sends DESC, ranked.user_id
  `;
}

function isStatementTimeout(error: unknown): boolean {
  for (let cause: unknown = error; cause instanceof Error; cause = cause.cause) {
    if ('code' in cause && cause.code === '57014') {
      return true;
    }
  }
  return false;
}

async function buildSharedSends(viewerUserId: string, boardType: string): Promise<SharedSendsRow[]> {
  if (builds >= MAX_CONCURRENT_BUILDS) {
    throw new SharedSendsBusyError('Too many shared-sends lists are being built');
  }
  builds += 1;
  const startedAt = performance.now();
  try {
    for (const sendsCompared of SENDS_COMPARED) {
      try {
        const rows = await dbRead.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, true)`);
          return executeRows<SharedSendsRow>(tx, sharedSendsQuery(viewerUserId, boardType, sendsCompared));
        });
        logSlowRead('sharedSends', startedAt, { boardType, sendsCompared, rows: rows.length });
        return rows.map((row) => ({ userId: row.userId, sharedSends: Number(row.sharedSends) }));
      } catch (error) {
        if (!isStatementTimeout(error)) {
          throw error;
        }
        logSlowRead('sharedSends', startedAt, { boardType, sendsCompared, failed: true });
      }
    }
    // Both reads ran out of time. An empty list is kept, so the climber's next
    // climb does not start the same two reads again.
    return [];
  } finally {
    builds -= 1;
  }
}

/**
 * Shared sends by climber id for `viewerUserId` on `boardType`, most first.
 *
 * Empty on spray walls. Every wall is the same board type there, so a count
 * would add up sends across walls, including one where that climber asked not
 * to be named.
 *
 * Never throws: the list is extra, and the climb's logs must load without it.
 */
export async function sharedSendsByClimber(
  viewerUserId: string,
  boardType: string,
): Promise<ReadonlyMap<string, number>> {
  if (boardType === 'spray') {
    return new Map();
  }
  try {
    const rows = await readThroughRedis<SharedSendsRow[]>({
      key: `boardsesh:shared-sends:${CACHE_VERSION}:${boardType}:${viewerUserId}`,
      ttlSeconds: TTL_SECONDS,
      label: 'SharedSends',
      load: () => buildSharedSends(viewerUserId, boardType),
    });
    return new Map(rows.map((row) => [row.userId, row.sharedSends]));
  } catch (error) {
    if (!(error instanceof SharedSendsBusyError)) {
      logger.error('[sharedSends] DB error:', error);
    }
    return new Map();
  }
}
