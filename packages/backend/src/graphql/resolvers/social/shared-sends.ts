import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { aliasedTable } from 'drizzle-orm/alias';
import { executeRows } from '@boardsesh/db/client';
import {
  notAuroraTwinDuplicate,
  publicClimbCondition,
  unavailableCatalogClimbCondition,
  userActivityVisibilityCondition,
} from '@boardsesh/db/queries';
import { boardClimbs, boardseshTicks } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { logger } from '../../../utils/logger';
import { logSlowRead } from '../shared/slow-read-log';
import { climbUuidCondition } from './climb-log-query';

const MIN_SHARED_CLIMBS = 50;
const STATEMENT_TIMEOUT_MS = 5_000;
const MAX_CONCURRENT_BUILDS = 2;
const BUILD_WAIT_MS = 2_000;
const BUILD_POLL_MS = 50;
type SharedSendsRow = { userId: string; sharedSends: number };
type SharedSends = ReadonlyMap<string, number>;
let builds = 0;

/**
 * This count now controls which logs a reader sees. A cached top 500, recent
 * sends only or replica lag can admit a climber after revocation or leave a
 * qualifying climber out. Ask the primary about just the authors here. Match
 * all angles and collapse both repeats and old uuids for the same climb.
 */
export function sharedSendsQuery(viewerUserId: string, boardType: string, canonicalClimbUuid: string) {
  const candidate = aliasedTable(boardseshTicks, 'candidate');
  const otherTick = aliasedTable(boardseshTicks, 'other_tick');
  return sql`
    WITH my_sends AS MATERIALIZED (
      SELECT DISTINCT COALESCE(old.canonical_uuid, mine.climb_uuid) AS climb_uuid
      FROM boardsesh_ticks mine
      LEFT JOIN board_climb_aliases old
        ON old.board_type = mine.board_type AND old.alias_uuid = mine.climb_uuid
      WHERE mine.user_id = ${viewerUserId} AND mine.board_type = ${boardType}
        AND mine.status IN ('flash', 'send')
    ),
    my_climbs AS MATERIALIZED (
      SELECT climb_uuid FROM my_sends
      WHERE EXISTS (
        SELECT 1 FROM board_climbs
        WHERE board_climbs.uuid = my_sends.climb_uuid AND board_climbs.board_type = ${boardType}
          AND ${publicClimbCondition(boardClimbs)} AND NOT board_climbs.is_hidden
          AND NOT ${unavailableCatalogClimbCondition()}
      )
    ),
    matching_uuids AS (
      SELECT climb_uuid, climb_uuid AS canonical FROM my_climbs
      UNION ALL
      SELECT old.alias_uuid, my_climbs.climb_uuid FROM my_climbs
      JOIN board_climb_aliases old ON old.board_type = ${boardType} AND old.canonical_uuid = my_climbs.climb_uuid
    ),
    restricted AS MATERIALIZED (
      SELECT entity_id FROM content_privacy WHERE entity_type = 'tick' AND audience <> 'public'
    ),
    candidates AS MATERIALIZED (
      SELECT DISTINCT candidate.user_id
      FROM boardsesh_ticks candidate
      WHERE candidate.board_type = ${boardType}
        AND ${climbUuidCondition(candidate, boardType, canonicalClimbUuid)}
        AND candidate.user_id <> ${viewerUserId}
        AND ${userActivityVisibilityCondition(candidate.userId, viewerUserId)}
    )
    SELECT other_tick.user_id AS "userId", count(DISTINCT matched.canonical)::int AS "sharedSends"
    FROM candidates
    JOIN boardsesh_ticks other_tick
      ON other_tick.user_id = candidates.user_id
      AND other_tick.board_type = ${boardType}
      AND other_tick.status IN ('flash', 'send')
    JOIN matching_uuids matched ON matched.climb_uuid = other_tick.climb_uuid
    WHERE (SELECT count(*) FROM my_climbs) >= ${MIN_SHARED_CLIMBS}
      AND other_tick.uuid NOT IN (SELECT entity_id FROM restricted WHERE entity_id IS NOT NULL)
      -- DISTINCT already counts a twin pair once. A second lookup matters
      -- only if the preferred twin could be a restricted log. A direct twin
      -- always shares its user, board, climb and send status.
      AND CASE WHEN other_tick.user_id IN (
        SELECT r.user_id FROM restricted JOIN boardsesh_ticks r ON r.uuid = restricted.entity_id
        WHERE r.board_type = ${boardType}
      ) THEN ${notAuroraTwinDuplicate(otherTick)} ELSE TRUE END
    GROUP BY other_tick.user_id
    HAVING count(DISTINCT matched.canonical) >= ${MIN_SHARED_CLIMBS}
  `;
}

async function buildSharedSends(viewerUserId: string, boardType: string, climbUuid: string): Promise<SharedSends> {
  for (let waited = 0; builds >= MAX_CONCURRENT_BUILDS; waited += BUILD_POLL_MS) {
    if (waited >= BUILD_WAIT_MS) {
      return new Map();
    }
    await sleep(BUILD_POLL_MS);
  }
  builds += 1;
  const startedAt = performance.now();
  try {
    const rows = await db.transaction(async (tx) => {
      await tx.execute(sql`
        SELECT set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, true),
               set_config('max_parallel_workers_per_gather', '0', true),
               set_config('jit', 'off', true)
      `);
      return executeRows<SharedSendsRow>(tx, sharedSendsQuery(viewerUserId, boardType, climbUuid));
    });
    logSlowRead('sharedSends', startedAt, { boardType, rows: rows.length });
    return new Map(rows.map((row) => [row.userId, Number(row.sharedSends)]));
  } catch {
    // No partial or stale overlap on failure. Other reasons still work.
    logger.warn('[sharedSends] could not count shared climbs');
    return new Map();
  } finally {
    builds -= 1;
  }
}

// The card and ranking arrive together. Share only a read already in flight
// for this reader and climb. No completed result can authorize a future page.
const inFlight = new Map<string, Promise<SharedSends>>();
export async function sharedSendsByClimber(
  viewerUserId: string,
  boardType: string,
  canonicalClimbUuid: string,
): Promise<SharedSends> {
  if (boardType === 'spray') {
    return new Map();
  }
  const key = JSON.stringify([viewerUserId, boardType, canonicalClimbUuid]);
  const pending = inFlight.get(key);
  if (pending) {
    return pending;
  }
  const read = buildSharedSends(viewerUserId, boardType, canonicalClimbUuid);
  inFlight.set(key, read);
  try {
    return await read;
  } finally {
    inFlight.delete(key);
  }
}
