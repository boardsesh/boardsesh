import type postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { v5 as uuidv5 } from 'uuid';
import { classifyMoonBoardLogRow } from '@boardsesh/shared-schema/moonboard-import';
import { boardseshTicks } from '../schema/app/ascents.js';
import { syncImportedTickOpinions } from '../queries/climb-opinions/import-ticks.js';
import { upsertClimbOpinion } from '../queries/climb-opinions/index.js';
import { climbOpinionWritesEnabled } from '../queries/climb-opinion-rollout.js';
import { lockUserTicksForImport } from '../queries/ticks/first-imported-tick.js';
import { recomputeClimbStatsBulk } from '../queries/climb-stats/recompute.js';
import { reconcileImportedTicks, type ReconcileScope } from '../queries/sessions/inferred/imported-ticks.js';
import { HOLDSETUP_TO_LAYOUT } from './identity.js';
import { moonBoardGradeToDifficultyId } from './identity.js';
import { MoonBoardLogbookCatalogueGap, MoonBoardLogbookNeedsAttention } from './errors.js';
import { applyMoonBoardLists, normalizeMoonBoardLists } from './lists.js';
import { keepAttemptRatings } from './logbook-attempt-ratings.js';
import { resolveCatalogueClimbs } from './logbook-catalogue.js';
import { matchExistingTicks, type ExistingTick } from './logbook-matching.js';
import { canNoteVariantTicks, noteVariantOnTick, tickVariant, withVariantNote } from './logbook-variants.js';
import { stampStatsForOfflineSync, stampTicksForOfflineSync } from './offline-sync-stamps.js';
import { MOONBOARD_LOGBOOK_IMPORT_NOTES } from './types.js';
import type {
  MoonBoardListImportResult,
  MoonBoardLogbookImportNotes,
  MoonBoardLogbookImportOptions,
  MoonBoardLogbookImportResult,
  MoonLogRow,
} from './types.js';
export type {
  MoonBoardLogbookImportNote,
  MoonBoardLogbookImportNotes,
  MoonBoardLogbookImportOptions,
  MoonBoardLogbookImportOutcome,
  MoonBoardLogbookImportResult,
  MoonLogRow,
} from './types.js';
export { MoonBoardLogbookCatalogueGap, MoonBoardLogbookNeedsAttention } from './errors.js';
export { MOONBOARD_LOGBOOK_IMPORT_NOTES } from './types.js';

// When an explicit attempt count disagrees with its label, the label wins. The
// CSV classifier keeps a fixed label's own count (flashed 1, 2nd try 2, ...) and
// raises a "more than 3" count below 4 to that bucket's minimum, 4.
const REST_ASCENT_LABELS = new Set([
  'flashed',
  'session flash',
  '2nd try',
  '3rd try',
  'more than 3 tries',
  '> 3 tries',
  '>3 tries',
  'project',
  'fail',
]);
/** Only known field meanings are accepted; unknown history holds the entire job. */
export function normalizeMoonBoardLogbook(snapshot: unknown): MoonLogRow[] {
  return normalizeWithNotes(snapshot).rows;
}

type Normalized = {
  rows: MoonLogRow[];
  /** Entries whose explicit count contradicted their label. */
  labelCounts: Set<string>;
  /** The personal rating of each rated attempt, by entry id; its tick carries none. */
  attemptRatings: Map<string, number>;
};

/** The normalized rows, plus what was adjusted on which entry. */
function normalizeWithNotes(snapshot: unknown): Normalized {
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
  const labelCounts = new Set<string>();
  const attemptRatings = new Map<string, number>();
  const rows = value.response.logbook.map((row, index): MoonLogRow => {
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
      (row.attempts !== null && !Number.isSafeInteger(row.attempts)) ||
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
    const explicitAttempts = row.attempts === null ? 0 : Number(row.attempts);
    let ascent: ReturnType<typeof classifyMoonBoardLogRow>;
    try {
      // Use the established CSV classification contract. A bucket's minimum
      // count (4 for >3; 1 for project/fail) is an approximation, not an exact history.
      // An unset count is 0, as an empty CSV cell is: the label decides.
      ascent = classifyMoonBoardLogRow({
        lineNumber: index + 1,
        problemId: Number(row.itemId),
        grade: typeof row.userGrade === 'string' ? row.userGrade : '',
        tries: String(row.tries),
        attempts: explicitAttempts,
        rating: quality,
        date: date[1],
      });
    } catch {
      throw new MoonBoardLogbookNeedsAttention('Unfamiliar ascent classification');
    }
    if (ascent.attemptCount > 2_147_483_647) {
      throw new MoonBoardLogbookNeedsAttention('Attempt count cannot be represented');
    }
    ids.add(id);
    if (ascent.status === 'attempt' && quality !== null) {
      attemptRatings.set(id, quality);
    }
    if (explicitAttempts !== 0 && explicitAttempts !== ascent.attemptCount) {
      labelCounts.add(id);
    }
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
      // Boardsesh attempt ticks carry no stars; a rated attempt's stars are kept
      // as the climber's rating of the climb (logbook-attempt-ratings.ts).
      quality: ascent.status === 'attempt' ? null : quality,
      comment: String(row.comment ?? ''),
      isBenchmark: row.isBenchmark,
    };
  });
  return { rows, labelCounts, attemptRatings };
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
  const { rows, labelCounts, attemptRatings } = normalizeWithNotes(snapshot);
  // Validate every list before the transaction opens, so a malformed one writes nothing.
  const listSnapshot = (snapshot as { lists?: unknown }).lists;
  const lists = listSnapshot === undefined ? undefined : normalizeMoonBoardLists(listSnapshot);
  const rollback = new Error('moonboard_logbook_dry_run');
  let inserted = 0;
  let claimed = 0;
  let unresolvedProblemIds: number[] = [];
  const notes = Object.fromEntries(
    MOONBOARD_LOGBOOK_IMPORT_NOTES.map((note) => [note, 0]),
  ) as MoonBoardLogbookImportNotes;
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
      const aliases = await connection<{ alias_uuid: string; canonical_uuid: string; source: string }[]>`
        SELECT alias_uuid, canonical_uuid, source FROM board_climb_aliases WHERE board_type = 'moonboard'`;
      const byAlias = new Map(aliases.map((alias) => [alias.alias_uuid, alias.canonical_uuid]));
      // A method variant's alias names its method; its ticks say so in their comment.
      const sourceByAlias = new Map(aliases.map((alias) => [alias.alias_uuid, alias.source]));
      let variantNoteAccess: Promise<boolean> | undefined;
      const resolution = await resolveCatalogueClimbs(connection, pending, byAlias);
      const { resolved } = resolution;
      unresolvedProblemIds = resolution.unresolvedProblemIds;
      if (unresolvedProblemIds.length && !options.acceptsPartialImport) {
        throw new MoonBoardLogbookCatalogueGap();
      }
      notes.catalogue_gap = pending.length - resolved.length;
      // Adjustments count once, in the run that writes the entry.
      notes.attempt_count_from_label = resolved.filter(({ row }) => labelCounts.has(row.entryId)).length;
      const dates = resolved.map(({ row }) => row.climbedAt.slice(0, 10)).sort();
      // Freeze candidates before any claim/insert. Otherwise one source receipt
      // could hide a shared candidate from a later source row in this same job.
      const candidates = dates.length
        ? await connection<ExistingTick[]>`
        SELECT t.uuid, t.climb_uuid, t.angle, t.climbed_at::date::text AS climbed_date, t.status, t.attempt_count
        FROM boardsesh_ticks t WHERE t.user_id = ${userId} AND t.board_type = 'moonboard'
        AND t.climbed_at::date BETWEEN ${dates[0]}::date AND ${dates[dates.length - 1]}::date
        AND NOT EXISTS (SELECT 1 FROM moonboard_logbook_entries e WHERE e.tick_uuid = t.uuid)
        ORDER BY t.uuid FOR UPDATE`
        : [];
      // Receipted entries still count towards a day's group size, so a retry
      // decides flash/send pairing as a single run with every entry would.
      // Waiting entries may join a day later, so no day they could join is
      // decided as a single entry in this run either.
      const receipted = resolved.length
        ? await resolveCatalogueClimbs(
            connection,
            rows.filter((row) => received.has(row.entryId)),
            byAlias,
          )
        : { resolved: [], waiting: [] };
      const matches = matchExistingTicks(
        resolved,
        candidates,
        byAlias,
        [...receipted.resolved, ...resolved],
        [...receipted.waiting.map((entry) => ({ ...entry, receipted: true })), ...resolution.waiting],
      );
      const usedTicks = new Set<string>();
      const plan = resolved.map((entry, index) => {
        const match = matches[index];
        const tickUuid =
          match.tick?.uuid ??
          uuidv5(JSON.stringify(['moonboard-logbook', userId, accountId, entry.row.entryId]), uuidv5.URL);
        // Matching gives each tick at most one entry; this backstops a new
        // tick's uuid ever meeting an existing one.
        if (usedTicks.has(tickUuid)) {
          throw new MoonBoardLogbookNeedsAttention('Two source entries resolve to one tick');
        }
        usedTicks.add(tickUuid);
        return { ...entry, match, tickUuid };
      });
      const changes: { boardType: 'moonboard'; climbUuid: string; angle: number }[] = [];
      // A claim keeps the tick's time; only a new tick can join or bridge a session.
      const insertedClimbedAts: string[] = [];
      for (const { row, canonical, match, tickUuid } of plan) {
        const variant = tickVariant(row, sourceByAlias);
        if (match.action === 'claim' || match.action === 'link') {
          // Preserve all user-authored fields while recording upstream provenance.
          // A linked tick disagrees on status or attempts and keeps the
          // climber's version too; only its provenance moves, because the
          // ascent is now in MoonBoard's upstream count and a native label
          // would count it a second time in Boardsesh's.
          // The user filter repeats the candidate read's, so a claim can only ever
          // touch this climber's own tick, whatever the uuid turns out to be.
          const claim = await connection`UPDATE boardsesh_ticks SET climb_uuid = ${canonical},
            origin = CASE WHEN origin = 'native' THEN 'moonboard_import'::tick_origin ELSE origin END
            WHERE uuid = ${tickUuid} AND user_id = ${userId}`;
          if (claim.count !== 1) {
            throw new MoonBoardLogbookNeedsAttention('A matched tick is not this climber’s');
          }
          if (climbOpinionWritesEnabled()) {
            await upsertClimbOpinion(db, {
              boardType: 'moonboard',
              climbUuid: canonical,
              userId,
              angle: row.angle,
              origin: 'moonboard_import',
              status: row.status,
              decidedAt: new Date(row.climbedAt.slice(0, 10)),
              difficulty: row.difficulty ?? undefined,
              rating: row.quality ?? undefined,
            });
          }
          claimed++;
          if (variant && (await (variantNoteAccess ??= canNoteVariantTicks(connection)))) {
            await noteVariantOnTick(connection, userId, tickUuid, variant.method);
          } else if (variant) {
            // A login without the right pairs the entry exactly as it would
            // otherwise, receipt included, and only the line is left off.
            notes.variant_note_skipped++;
          }
          if (match.action === 'link') {
            notes.existing_tick_disagrees++;
          }
          if (match.tick.climb_uuid !== canonical) {
            changes.push({ boardType: 'moonboard', climbUuid: match.tick.climb_uuid, angle: row.angle });
          }
          changes.push({ boardType: 'moonboard', climbUuid: canonical, angle: row.angle });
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
            // After cutover preserve a rated attempt's historical stars too.
            quality: row.quality ?? (climbOpinionWritesEnabled() ? (attemptRatings.get(row.entryId) ?? null) : null),
            comment: withVariantNote(row.comment, variant?.note),
            isBenchmark: row.isBenchmark,
            climbedAt: row.climbedAt,
          });
          inserted++;
          insertedClimbedAts.push(row.climbedAt);
          if (match.reason === 'repeat') {
            notes.repeated_entry_new_tick++;
          } else if (match.reason === 'other_kind') {
            notes.existing_tick_other_kind++;
          }
          changes.push({ boardType: 'moonboard', climbUuid: canonical, angle: row.angle });
        }
        await connection`INSERT INTO moonboard_logbook_entries (user_id, account_id, entry_id, tick_uuid)
          VALUES (${userId}, ${accountId}, ${row.entryId}, ${tickUuid})`;
      }
      // Group the new ticks into sessions, once per window, inside this import. A
      // failed window rolls back to its savepoint and is logged; the import commits.
      const savepointScope: ReconcileScope = (work) =>
        connection.savepoint((savepoint) =>
          work(drizzle(Object.assign(savepoint, { options: client.options }) as unknown as postgres.Sql)),
        ) as ReturnType<typeof work>;
      await reconcileImportedTicks(db, userId, insertedClimbedAts, { scope: savepointScope });
      const kept = await keepAttemptRatings(
        db,
        userId,
        resolved.flatMap(({ row, canonical }) => {
          const rating = attemptRatings.get(row.entryId);
          return rating === undefined ? [] : [{ ...row, canonical, rating }];
        }),
      );
      notes.attempt_rating_kept_separately = kept.written;
      notes.attempt_rating_already_rated = kept.alreadyRated;
      await syncImportedTickOpinions(
        db,
        userId,
        'moonboard',
        'moonboard_import',
        plan.filter(({ match }) => match.action === 'insert').map(({ tickUuid }) => tickUuid),
      );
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
      await options.beforeCommit?.(connection, { unresolvedProblemIds: [...unresolvedProblemIds] });
      if (options.dryRun) {
        throw rollback;
      }
    });
  } catch (error) {
    if (error !== rollback) {
      throw error;
    }
  }
  const result = { count: rows.length, inserted, claimed, unresolvedProblemIds, notes };
  return listResult ? { ...result, lists: listResult } : result;
}
