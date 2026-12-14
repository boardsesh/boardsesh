import type postgres from 'postgres';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { v5 as uuidv5 } from 'uuid';
import { classifyMoonBoardLogRow } from '@boardsesh/shared-schema/moonboard-import';
import { boardseshTicks } from '../schema/app/ascents.js';
import { boardClimbStats } from '../schema/boards/unified.js';
import { lockUserTicksForImport } from '../queries/ticks/first-imported-tick.js';
import { recomputeClimbStatsBulk } from '../queries/climb-stats/recompute.js';
import { catalogClimbUuid, terminalCanonicalUuid, HOLDSETUP_TO_LAYOUT } from './identity.js';
import { moonBoardGradeToDifficultyId } from './identity.js';
import { MoonBoardLogbookNeedsAttention } from './errors.js';
import { applyMoonBoardLists, normalizeMoonBoardLists } from './lists.js';
import type {
  MoonBoardListImportResult,
  MoonBoardLogbookImportOptions,
  MoonBoardLogbookImportResult,
  MoonLogRow,
} from './types.js';
export type { MoonBoardLogbookImportOptions, MoonBoardLogbookImportResult, MoonLogRow } from './types.js';
export { MoonBoardLogbookNeedsAttention } from './errors.js';

// A nonzero explicit count is authoritative; reject contradictions before the
// broader CSV classifier can replace that evidence with a label's fixed bucket.
const FIXED_LABEL_COUNTS = new Map([
  ['flashed', 1],
  ['session flash', 1],
  ['2nd try', 2],
  ['3rd try', 3],
]);
const MANY_ATTEMPT_LABELS = new Set(['more than 3 tries', '> 3 tries', '>3 tries']);
const REST_ASCENT_LABELS = new Set([...FIXED_LABEL_COUNTS.keys(), ...MANY_ATTEMPT_LABELS, 'project', 'fail']);
/** Only known field meanings are accepted; unknown history holds the entire job. */
export function normalizeMoonBoardLogbook(snapshot: unknown): MoonLogRow[] {
  const value = snapshot as {
    schemaVersion: number;
    scope: string;
    count: number;
    observedAppCount: number;
    response: { gyms: unknown[]; logbook: Record<string, unknown>[] };
  };
  if (
    !value ||
    value.schemaVersion !== 1 ||
    value.scope !== 'authenticated_account_own_logbook' ||
    !Number.isInteger(value.count) ||
    value.count < 0 ||
    value.count > 10000 ||
    value.count !== value.observedAppCount ||
    !Array.isArray(value.response?.gyms) ||
    Object.keys(value.response).sort().join(',') !== 'gyms,logbook' ||
    !Array.isArray(value.response?.logbook) ||
    value.response.logbook.length !== value.count
  ) {
    throw new MoonBoardLogbookNeedsAttention('Logbook completeness is not established');
  }
  const ids = new Set<string>();
  return value.response.logbook.map((row, index) => {
    if (!row || typeof row !== 'object') {
      throw new MoonBoardLogbookNeedsAttention('Invalid logbook record');
    }
    const id = String(row.apiId);
    const angle = /^([0-9]+)°$/.exec(String(row.climbedAngle));
    const date = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.0+)?$/.exec(String(row.dateClimbed));
    const parsedDate = date ? new Date(`${date[1]}T12:00:00Z`) : new Date(NaN);
    // These are the member's personal fields; grade/rating are community metadata.
    const resolveDifficulty = () => {
      if (row.userGrade === null || (typeof row.userGrade === 'string' && !row.userGrade.trim())) {
        return null;
      }
      if (typeof row.userGrade === 'string') {
        return moonBoardGradeToDifficultyId(row.userGrade);
      }
      return undefined;
    };
    const difficulty = resolveDifficulty();
    const resolveQuality = () => {
      if (row.userRating === null || row.userRating === 0) {
        return null;
      }
      if (Number.isSafeInteger(row.userRating) && Number(row.userRating) >= 1 && Number(row.userRating) <= 5) {
        return Number(row.userRating);
      }
      return undefined;
    };
    const quality = resolveQuality();
    const label = typeof row.tries === 'string' ? row.tries.trim().replace(/\s+/g, ' ').toLowerCase() : '';
    if (
      !Number.isSafeInteger(row.apiId) ||
      Number(row.apiId) <= 0 ||
      ids.has(id) ||
      !Number.isSafeInteger(row.itemId) ||
      Number(row.itemId) <= 0 ||
      !Number.isSafeInteger(row.setup) ||
      !HOLDSETUP_TO_LAYOUT[Number(row.setup)] ||
      !Number.isSafeInteger(row.configuration) ||
      Number(row.configuration) <= 0 ||
      !angle ||
      ![25, 40].includes(Number(angle[1])) ||
      !date ||
      !Number.isFinite(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date[1] ||
      row.logbookType !== 'problem' ||
      !REST_ASCENT_LABELS.has(label) ||
      !Number.isSafeInteger(row.attempts) ||
      Number(row.attempts) < 0 ||
      !Object.hasOwn(row, 'userGrade') ||
      !Object.hasOwn(row, 'userRating') ||
      difficulty === undefined ||
      quality === undefined ||
      (row.comment != null && typeof row.comment !== 'string') ||
      typeof row.isBenchmark !== 'boolean'
    ) {
      throw new MoonBoardLogbookNeedsAttention('Unfamiliar logbook identity, date, grade or ascent type');
    }
    const explicitAttempts = Number(row.attempts);
    const fixedCount = FIXED_LABEL_COUNTS.get(label);
    if (
      explicitAttempts !== 0 &&
      ((fixedCount !== undefined && explicitAttempts !== fixedCount) ||
        (MANY_ATTEMPT_LABELS.has(label) && explicitAttempts < 4))
    ) {
      throw new MoonBoardLogbookNeedsAttention('Explicit attempt count contradicts its ascent label');
    }
    let ascent: ReturnType<typeof classifyMoonBoardLogRow>;
    try {
      // Use the established CSV classification contract. A bucket's minimum
      // count (4 for >3; 1 for project/fail) is an approximation, not an exact history.
      ascent = classifyMoonBoardLogRow({
        lineNumber: index + 1,
        problemId: Number(row.itemId),
        grade: typeof row.userGrade === 'string' ? row.userGrade : '',
        tries: String(row.tries),
        attempts: Number(row.attempts),
        rating: quality,
        date: date[1],
      });
    } catch {
      throw new MoonBoardLogbookNeedsAttention('Unfamiliar ascent classification');
    }
    if (ascent.attemptCount > 2_147_483_647) {
      throw new MoonBoardLogbookNeedsAttention('Attempt count cannot be represented');
    }
    if (ascent.status === 'attempt' && quality !== null) {
      throw new MoonBoardLogbookNeedsAttention('An attempt carries a personal rating that cannot be preserved');
    }
    ids.add(id);
    // Midnight values represent calendar dates in the source logbook. Match the
    // existing Moon importer's neutral-noon date convention; do not infer an instant.
    return {
      entryId: id,
      problemId: Number(row.itemId),
      setup: Number(row.setup),
      angle: Number(angle[1]),
      climbedAt: `${date[1]} 12:00:00`,
      status: ascent.status,
      attemptCount: ascent.attemptCount,
      difficulty,
      quality,
      comment: String(row.comment ?? ''),
      isBenchmark: row.isBenchmark,
    };
  });
}

type Candidate = {
  uuid: string;
  climb_uuid: string;
  angle: number;
  climbed_date: string;
  status: string;
  attempt_count: number;
};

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
async function stampTicksForOfflineSync(db: DrizzleDb, userId: string, tickUuids: readonly string[]): Promise<void> {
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
async function stampStatsForOfflineSync(db: DrizzleDb, statsKeys: readonly { climbUuid: string }[]): Promise<void> {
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

/**
 * Atomically import a complete snapshot, recording durable source identities.
 * A snapshot that also carries `lists` brings favourites and lists over in the
 * same transaction; one without it imports the logbook alone, as before.
 */
export async function applyMoonBoardLogbook(
  client: postgres.Sql,
  userId: string,
  accountId: string,
  snapshot: unknown,
  options: MoonBoardLogbookImportOptions = {},
): Promise<MoonBoardLogbookImportResult> {
  if ((snapshot as { accountId?: string } | null)?.accountId !== accountId) {
    throw new MoonBoardLogbookNeedsAttention('Snapshot belongs to another account');
  }
  const rows = normalizeMoonBoardLogbook(snapshot);
  // Validate every list before the transaction opens, so a malformed one writes nothing.
  const listSnapshot = (snapshot as { lists?: unknown }).lists;
  const lists = listSnapshot === undefined ? undefined : normalizeMoonBoardLists(listSnapshot);
  const rollback = new Error('moonboard_logbook_dry_run');
  let inserted = 0;
  let claimed = 0;
  let listResult: MoonBoardListImportResult | undefined;
  try {
    await client.begin(async (connection) => {
      const db = drizzle(Object.assign(connection, { options: client.options }) as unknown as postgres.Sql);
      // This MUST precede candidate reads and row locks, matching edit/delete writers.
      // It also freezes the first-import time before a claim relabels a native tick.
      await lockUserTicksForImport(db, userId, 'moonboard');
      await connection`SELECT pg_advisory_xact_lock(hashtext(${`moonboard-logbook:${userId}`}))`;
      const receipts = await connection<{ entry_id: string }[]>`
        SELECT entry_id FROM moonboard_logbook_entries WHERE user_id = ${userId} AND account_id = ${accountId}`;
      const received = new Set(receipts.map((receipt) => receipt.entry_id));
      const pending = rows.filter((row) => !received.has(row.entryId));
      const aliases = await connection<{ alias_uuid: string; canonical_uuid: string }[]>`
        SELECT alias_uuid, canonical_uuid FROM board_climb_aliases WHERE board_type = 'moonboard'`;
      const byAlias = new Map(aliases.map((alias) => [alias.alias_uuid, alias.canonical_uuid]));
      const resolved = pending.map((row) => {
        const alias = catalogClimbUuid({ id: row.problemId });
        const canonical = byAlias.has(alias) ? terminalCanonicalUuid(alias, byAlias) : undefined;
        if (!canonical) {
          throw new MoonBoardLogbookNeedsAttention('An upstream problem has no canonical climb');
        }
        return { row, canonical };
      });
      // Validate the entire catalogue mapping before touching ticks or receipts.
      if (resolved.length) {
        const wanted = JSON.stringify(
          resolved.map(({ row, canonical }) => ({
            uuid: canonical,
            layout_id: HOLDSETUP_TO_LAYOUT[row.setup],
            angle: row.angle,
          })),
        );
        const invalid = await connection`
          SELECT k.uuid FROM jsonb_to_recordset(${wanted}::jsonb) AS k(uuid text, layout_id integer, angle integer)
          WHERE (SELECT count(*) FROM board_climbs c JOIN board_climb_stats s
            ON s.board_type = c.board_type AND s.climb_uuid = c.uuid
            WHERE c.board_type = 'moonboard' AND c.uuid = k.uuid
            AND c.layout_id = k.layout_id AND s.angle = k.angle) <> 1`;
        if (invalid.length) {
          throw new MoonBoardLogbookNeedsAttention('Climb setup or angle does not resolve');
        }
      }
      const dates = pending.map((row) => row.climbedAt.slice(0, 10)).sort();
      // Freeze candidates before any claim/insert. Otherwise one source receipt
      // could hide a shared candidate from a later source row in this same job.
      const candidates = dates.length
        ? await connection<Candidate[]>`
        SELECT t.uuid, t.climb_uuid, t.angle, t.climbed_at::date::text AS climbed_date, t.status, t.attempt_count
        FROM boardsesh_ticks t WHERE t.user_id = ${userId} AND t.board_type = 'moonboard'
        AND t.climbed_at::date BETWEEN ${dates[0]}::date AND ${dates[dates.length - 1]}::date
        AND NOT EXISTS (SELECT 1 FROM moonboard_logbook_entries e WHERE e.tick_uuid = t.uuid)
        ORDER BY t.uuid FOR UPDATE`
        : [];
      const key = (canonical: string, angle: number, date: string) => JSON.stringify([canonical, angle, date]);
      const indexed = new Map<string, Candidate[]>();
      for (const candidate of candidates) {
        const canonical = terminalCanonicalUuid(candidate.climb_uuid, byAlias);
        if (!canonical) {
          continue;
        }
        const candidateKey = key(canonical, candidate.angle, candidate.climbed_date);
        const group = indexed.get(candidateKey) ?? [];
        group.push(candidate);
        indexed.set(candidateKey, group);
      }
      const usedTicks = new Set<string>();
      const plan = resolved.map(({ row, canonical }) => {
        const matches = indexed.get(key(canonical, row.angle, row.climbedAt.slice(0, 10))) ?? [];
        if (
          matches.length > 1 ||
          (matches[0] && (matches[0].status !== row.status || matches[0].attempt_count !== row.attemptCount))
        ) {
          throw new MoonBoardLogbookNeedsAttention('Existing logbook history matches ambiguously');
        }
        const candidate = matches[0];
        const tickUuid =
          candidate?.uuid ?? uuidv5(JSON.stringify(['moonboard-logbook', userId, accountId, row.entryId]), uuidv5.URL);
        if (usedTicks.has(tickUuid)) {
          throw new MoonBoardLogbookNeedsAttention('Two source entries resolve to one tick');
        }
        usedTicks.add(tickUuid);
        return { row, canonical, candidate, tickUuid };
      });
      const changes: { boardType: 'moonboard'; climbUuid: string; angle: number }[] = [];
      for (const { row, canonical, candidate, tickUuid } of plan) {
        if (candidate) {
          // Preserve all user-authored fields while recording upstream provenance.
          // The user filter repeats the candidate read's, so a claim can only ever
          // touch this climber's own tick, whatever the uuid turns out to be.
          const claim = await connection`UPDATE boardsesh_ticks SET climb_uuid = ${canonical},
            origin = CASE WHEN origin = 'native' THEN 'moonboard_import'::tick_origin ELSE origin END
            WHERE uuid = ${tickUuid} AND user_id = ${userId}`;
          if (claim.count !== 1) {
            throw new MoonBoardLogbookNeedsAttention('A matched tick is not this climber’s');
          }
          claimed++;
          if (candidate.climb_uuid !== canonical) {
            changes.push({ boardType: 'moonboard', climbUuid: candidate.climb_uuid, angle: row.angle });
          }
        } else {
          await db.insert(boardseshTicks).values({
            uuid: tickUuid,
            userId,
            boardType: 'moonboard',
            climbUuid: canonical,
            angle: row.angle,
            origin: 'moonboard_import',
            status: row.status,
            attemptCount: row.attemptCount,
            difficulty: row.difficulty,
            quality: row.quality,
            comment: row.comment,
            isBenchmark: row.isBenchmark,
            climbedAt: row.climbedAt,
          });
          inserted++;
        }
        changes.push({ boardType: 'moonboard', climbUuid: canonical, angle: row.angle });
        await connection`INSERT INTO moonboard_logbook_entries (user_id, account_id, entry_id, tick_uuid)
          VALUES (${userId}, ${accountId}, ${row.entryId}, ${tickUuid})`;
      }
      // Acquire the statistics row locks before writing list timestamps. Reuse
      // the recompute's guarded seed for missing alias rows and the worker's
      // existing grants. This extra pass is needed only when importing lists.
      if (lists && changes.length) {
        await recomputeClimbStatsBulk(db, changes);
      }
      if (lists) {
        listResult = await applyMoonBoardLists(db, userId, accountId, lists, byAlias);
      }
      // List writes can wait too. Stamp ticks afterwards, then recompute from a
      // fresh snapshot: merely re-dating the earlier aggregate could hide a
      // concurrent send whose own recompute was lost from the hourly self-heal.
      await stampTicksForOfflineSync(
        db,
        userId,
        plan.map(({ tickUuid }) => tickUuid),
      );
      if (changes.length) {
        await recomputeClimbStatsBulk(db, changes);
        await stampStatsForOfflineSync(db, changes);
      }
      await options.beforeCommit?.(connection);
      if (options.dryRun) {
        throw rollback;
      }
    });
  } catch (error) {
    if (error !== rollback) {
      throw error;
    }
  }
  return listResult
    ? { count: rows.length, inserted, claimed, lists: listResult }
    : { count: rows.length, inserted, claimed };
}
