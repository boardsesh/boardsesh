import { and, eq, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardseshTicks } from '../schema/app/ascents.js';
import { boardClimbStats } from '../schema/boards/unified.js';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

// The transaction's start as the zoneless updated_at columns store it: what a
// column default, and the updated_at triggers, wrote in this transaction.
const TRANSACTION_START = sql`now()::timestamp`;
const STAMP_CHUNK = 5_000;

/*
 * Re-dating for offline sync. A device pulls ticks and statistics by
 * `(updated_at, id)` and waits only the pull's 30-second stability window for
 * an older stamp to commit. An inserted tick, a claimed tick and a recomputed
 * statistics row all carry `now()`, the transaction's start. That start comes
 * before a wait on the per-climber locks and up to 10,000 tick writes. A tick
 * saved on a phone meanwhile can be pulled, and the device's cursor moved past
 * every imported row, before the import commits. So the import ends by moving
 * those stamps to `clock_timestamp()`, in this order:
 *
 *   1. ticks (stampTicksForOfflineSync);
 *   2. the statistics recompute;
 *   3. the recomputed statistics (stampStatsForOfflineSync), straight after it.
 *
 * When importing lists too, an unstamped statistics recompute first seeds and
 * locks the affected rows, then the list writes run before these three steps.
 * This acquires existing statistics row locks before lists, and puts list
 * lock waits ahead of the final tick stamps.
 * The second recompute is deliberate: it reads ticks again after the list
 * writes, so the final statistics stamp still describes a fresh aggregate.
 *
 * Ticks go first so each statistics row ends newer than the imported ticks it
 * counts, and the hourly self-heal (findStaleClimbStatsKeys) does not see them
 * as a dropped recompute. Statistics are stamped straight after the recompute,
 * not at the end, so the stamp stays close to the moment the recompute read the
 * ticks. A later stamp would hide from the self-heal a tick another climber
 * saved on the same climb in between, if that climber's own recompute were
 * lost.
 *
 * Only rows that still carry the transaction's start move, so a claim or
 * recompute that changed nothing keeps its stamp and is not sent again.
 * Neither BEFORE UPDATE trigger puts `now()` back: both ignore an update that
 * changes `updated_at` alone (migrations 0146 and 0195). The statistics
 * trigger's `sync_seq` stays as it is; it only orders rows with the same
 * `updated_at`. Each re-dated tick writes one more `logbook_changes` row, and a
 * claimed tick in a session two more `logbook_session_changes` rows (old and
 * new session), because the partner feeds treat `updated_at` as a field.
 *
 * Favourites, playlists and playlist climbs need no pass here. lists.ts writes
 * them with `clock_timestamp()`, after the initial statistics recompute has
 * acquired its row locks. Their own playlist/favourite locks can also wait, so
 * ticks and statistics get their final stamps only after those list writes.
 * The remaining recompute/stamps and commit must fit the sync stability window.
 */

/** Step 1: the ticks this import inserted or claimed. */
export async function stampTicksForOfflineSync(
  db: DrizzleDb,
  userId: string,
  tickUuids: readonly string[],
): Promise<void> {
  for (let start = 0; start < tickUuids.length; start += STAMP_CHUNK) {
    await db
      .update(boardseshTicks)
      .set({ updatedAt: sql`clock_timestamp()` })
      .where(
        and(
          eq(boardseshTicks.userId, userId),
          inArray(boardseshTicks.uuid, tickUuids.slice(start, start + STAMP_CHUNK)),
          eq(boardseshTicks.updatedAt, TRANSACTION_START),
        ),
      );
  }
}

/** Step 3: the statistics rows the recompute just changed. */
export async function stampStatsForOfflineSync(
  db: DrizzleDb,
  statsKeys: readonly { climbUuid: string }[],
): Promise<void> {
  // Whole climbs rather than (climb, angle) keys: the recompute touched only
  // this import's keys, so the start-time filter selects exactly those rows. A
  // row it did not change fails the filter in this snapshot and is skipped
  // without waiting on another writer's lock.
  const climbUuids = [...new Set(statsKeys.map((key) => key.climbUuid))];
  for (let start = 0; start < climbUuids.length; start += STAMP_CHUNK) {
    await db
      .update(boardClimbStats)
      .set({ updatedAt: sql`clock_timestamp()` })
      .where(
        and(
          eq(boardClimbStats.boardType, 'moonboard'),
          inArray(boardClimbStats.climbUuid, climbUuids.slice(start, start + STAMP_CHUNK)),
          eq(boardClimbStats.updatedAt, TRANSACTION_START),
        ),
      );
  }
}
