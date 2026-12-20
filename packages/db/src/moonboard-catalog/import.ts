import fs from 'fs';
import path from 'path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { describeDatabaseHost } from '../client/config.js';
import { dailyInputFiles, dailySelection, type DailyCatalogOptions, type DailyCatalogResult } from './daily.js';
import { writeDailyBoard } from './daily-write.js';
import { stageCatalogBatch } from './batch.js';
import { buildExistingIndex, writeCatalogBoard } from './board-writes.js';
import { HOLDSETUP_TO_LAYOUT, type MoonBoardCatalogFile } from './catalog-helpers.js';
import type { CatalogImportLogger } from './logger.js';
import { resolveExplicitDatabaseTarget } from './database-url.js';
import {
  buildCatalogRunReport,
  clearExistingCatalogReport,
  reportJsonDirectoryIsWritable,
  reportJsonParentDirExists,
  reportJsonTargetIsDirectory,
  writeCatalogRunReportAtomic,
  zeroCatalogRunCounters,
  type CatalogBoardRunReport,
  type CatalogRunCounters,
  type CatalogRunReport,
} from './report.js';
import {
  acquireCatalogImportLock,
  assertCatalogImportLockHeld,
  MOONBOARD_CATALOG_IMPORT_LOCK_KEY,
  releaseCatalogImportLock,
} from './run-lock.js';
import { logCatalogRunSummary, logStagedBoard } from './summary.js';
import { loadCatalogVariantFacts } from './variants.js';

// =============================================================================
// MoonBoard catalog import (all 7 boards)
// =============================================================================
// Imports the full MoonBoard catalog dataset. One file per board, each
// { count, holdsetup, problems[] }. We write ONE climb row per problem —
// angle-agnostic, matching Kilter/Tension — and one board_climb_stats row per
// graded angle (typically 25° and 40°) under that same climb UUID.
//
// MERGE IN PLACE (non-destructive): the dataset re-keys identities (stable
// problem id) vs the rows already in prod (keyed on apiId / name+setter). To
// avoid duplicating ~163k existing MoonBoard climbs — and to keep their UUIDs,
// URLs, ticks and favourites intact — we match each incoming climb to an
// existing one by (layout_id, hold_fingerprint), tie-breaking on
// case-insensitive name. A match reuses the existing UUID (so the upsert updates
// it in place, backfilling the 2024 quality/ascensionist gap); a miss mints a
// stable id-based UUID and inserts — unless the problem already owns climb rows
// from an earlier import, which means its holds drifted rather than that it's
// new, and it's skipped loudly instead. Stat upserts are monotonic — they never
// overwrite an existing grade/quality with null or drop an ascent count.
//
// WITHDRAWN PROBLEMS: MoonBoard soft-deletes a withdrawn problem (sets
// dateDeleted, rewrites the setter to "MoonBoardSystem") and keeps returning it
// from the API. We skip importing it AND stop listing the climb it already owns
// — rows, holds, aliases, ticks and beta links all stay, so a logbook entry
// still resolves; the climb just leaves search, matching the MoonBoard app. A
// problem that vanishes from the API entirely is NOT handled here: absence from
// a paginated capture is much weaker evidence than a dateDeleted flag (the app
// API filters rows out of its own pagination window). Use
// report-moonboard-withdrawn.ts to see those.
//
// Runs from scripts/import-moonboard-catalog.ts (the CLI) and from the
// packaged library (`@boardsesh/db/moonboard-catalog`). Both go through
// runMoonBoardCatalogImport below, so the run lock, the report and the
// report-directory write probe are the same code either way.
// =============================================================================

// Thrown to abort a dry-run transaction after the writes have been attempted.
// Same trick as import-aurora-board-unified.ts: the rehearsal exercises every
// constraint, index and trigger for real, then rolls the whole file back.
const DRY_RUN_ROLLBACK = new Error('__dry_run_rollback__');

/**
 * Where the import writes. The importer always opens and closes its OWN
 * connection (`max: 1, max_lifetime: null`, no transforms) for the whole run:
 * the session-scoped run lock only covers the per-board transactions when they
 * all share one connection that nobody else uses and that is never recycled
 * (see run-lock.ts). A caller's client is deliberately not accepted — a
 * shared session would make the reentrant advisory lock pass for two runs at
 * once, and Drizzle rewrites a borrowed client's codecs in place.
 *  - `databaseUrl`: a direct connection string. A function is called inside
 *    the run, so a failure to resolve the URL still produces a report.
 *    It must name its host and database; the port defaults to 5432. A
 *    missing, blank or partial URL is refused (a failed report) rather than
 *    filled from the PG* variables.
 *  - `ssl`: passed to postgres.js as is (the URL's `sslmode` works too).
 * Never point it at a transaction-pooling proxy.
 */
export type MoonBoardCatalogDatabase = {
  databaseUrl: string | (() => string);
  ssl?: postgres.Options<Record<string, never>>['ssl'];
};

export type MoonBoardCatalogImportOptions = MoonBoardCatalogDatabase & {
  /** Directory of board files (`*.json`, one per board). */
  catalogDir: string;
  /** Attempt every write, then roll each board's transaction back. Copied verbatim into the report. */
  dryRun: boolean;
  /** Import only the board file whose `holdsetup` matches. */
  holdsetup?: number;
  /** Compare one complete setup with its last verified capture. */
  daily?: DailyCatalogOptions;
  /**
   * Opt in to variant aliases on a full import. Daily comparisons always
   * include aliases of changed variants in the rehearsed plan.
   */
  aliasMethodVariants?: boolean;
  /**
   * Also write the report here, atomically. The directory is checked (exists,
   * accepts a write) and any stale report removed before anything else runs.
   */
  reportPath?: string;
  /** Defaults to `console`. */
  logger?: CatalogImportLogger;
  /**
   * @internal CLI wording only: the flag name used for `reportPath` in
   * messages, and usage printed after a bad directory. Library callers omit it.
   */
  cliWording?: { reportPathName: string; usageText: string };
};

/** `lock-busy` means another run holds the run lock and nothing was touched; retry later. */
export type MoonBoardCatalogImportOutcome = 'completed' | 'failed' | 'lock-busy';

export type MoonBoardCatalogImportResult = {
  /** The same object `--report-json` writes. */
  report: CatalogRunReport;
  outcome: MoonBoardCatalogImportOutcome;
  /**
   * Climbs this run inserted, from boards whose transaction completed. On a
   * dry run these are the climbs a real run would insert; nothing was written.
   * Pass them to backfillMoonBoardRequiredSetIds as `climbUuids`.
   */
  insertedClimbUuids: string[];
  /** Actual daily writes and retry-safe verification targets. The regular report counts full input. */
  daily?: DailyCatalogResult;
};

/** Opens the run's one connection, logging the target first exactly as the CLI always has. */
function openConnection(options: MoonBoardCatalogDatabase, logger: CatalogImportLogger): postgres.Sql {
  const { databaseUrl, port } = resolveExplicitDatabaseTarget(
    typeof options.databaseUrl === 'function' ? options.databaseUrl() : options.databaseUrl,
  );
  logger.info(`🔄 Importing MoonBoard catalog to: ${describeDatabaseHost(databaseUrl)}`);
  // ONE direct connection for the run's whole lifetime — every per-board
  // transaction runs on it, which is what makes the session-scoped advisory
  // lock actually cover all of them. `max_lifetime: null` disables
  // postgres.js's default 30-60 minute connection recycling, which would
  // otherwise silently swap this connection out mid-run and drop the lock
  // with it. See run-lock.ts.
  return postgres(databaseUrl, {
    port,
    max: 1,
    max_lifetime: null,
    ...(options.ssl === undefined ? {} : { ssl: options.ssl }),
  });
}

/** One problem path per counter; the board row mirrors the totals. */
function addBoardCounters(totals: CatalogRunCounters, board: CatalogRunCounters): void {
  for (const key of Object.keys(totals) as (keyof CatalogRunCounters)[]) {
    totals[key] += board[key];
  }
}

/**
 * Imports a directory of MoonBoard catalog board files. Never throws for an
 * expected failure: every outcome comes back as a report (and is written to
 * `reportPath` when one is given and checks out).
 */
export async function runMoonBoardCatalogImport(
  options: MoonBoardCatalogImportOptions,
): Promise<MoonBoardCatalogImportResult> {
  const startedAt = new Date();
  const logger = options.logger ?? console;
  const { dryRun, holdsetup: onlyHoldsetup } = options;
  const catalogDir = path.resolve(options.catalogDir);
  const reportPath = options.reportPath === undefined ? undefined : path.resolve(options.reportPath);
  const reportPathName = options.cliWording?.reportPathName ?? 'reportPath';

  const boards: CatalogBoardRunReport[] = [];
  const totals = zeroCatalogRunCounters();
  const insertedClimbUuids: string[] = [];
  let dailyResult: DailyCatalogResult | undefined;
  let runError: string | undefined;
  let failedFile: string | undefined;
  let outcome: MoonBoardCatalogImportOutcome = 'completed';

  const buildReport = () =>
    buildCatalogRunReport({ dryRun, startedAt, finishedAt: new Date(), boards, totals, error: runError, failedFile });

  // Writes the report, if one was requested, with whatever state has
  // accumulated so far. Called from every exit path below — including ones
  // that never get near the database — so a scheduler polling the report path
  // always gets an answer, never silence.
  const finish = (): MoonBoardCatalogImportResult => {
    let report = buildReport();
    if (reportPath !== undefined) {
      try {
        writeCatalogRunReportAtomic(reportPath, report);
      } catch (writeError) {
        logger.error(`❌ Failed to write ${reportPathName} report:`, writeError);
        // A run a scheduler cannot verify is a failed run from its point of
        // view, even when the import itself succeeded.
        runError = runError ?? (writeError instanceof Error ? writeError.message : String(writeError));
        if (outcome === 'completed') {
          outcome = 'failed';
        }
        report = buildReport();
      }
    }
    return { report, outcome, insertedClimbUuids, ...(dailyResult ? { daily: dailyResult } : {}) };
  };

  // Validated and prepared before anything else touches the catalog directory
  // or the database, so every failure from here on has somewhere to report to.
  // A path that fails these checks gets no report written (there is nowhere
  // to write it); the caller still gets one back.
  if (reportPath !== undefined) {
    const reportPathProblem = (() => {
      if (reportJsonTargetIsDirectory(reportPath)) {
        return `target is a directory, not a file: ${reportPath}`;
      }
      if (!reportJsonParentDirExists(reportPath)) {
        return `parent directory not found: ${path.dirname(reportPath)}`;
      }
      // Proves the directory actually accepts a write, not just that it exists —
      // a read-only directory would otherwise let every board commit and only
      // then discover the final report can never be written.
      if (!reportJsonDirectoryIsWritable(reportPath)) {
        return `directory is not writable: ${path.dirname(reportPath)}`;
      }
      return undefined;
    })();
    if (reportPathProblem !== undefined) {
      logger.error(`❌ ${reportPathName} ${reportPathProblem}`);
      runError = `${reportPathName} ${reportPathProblem}`;
      return { report: buildReport(), outcome: 'failed', insertedClimbUuids };
    }
    // A STALE report from a previous run must never be mistaken for this
    // run's result if this run dies before it gets a chance to write its own.
    clearExistingCatalogReport(reportPath);
  }

  let catalogDirExists: boolean;
  let files: string[] = [];
  try {
    catalogDirExists = fs.existsSync(catalogDir) && fs.statSync(catalogDir).isDirectory();
    if (catalogDirExists) {
      files = fs
        .readdirSync(catalogDir)
        .filter((name) => name.toLowerCase().endsWith('.json'))
        .sort();
    }
  } catch (error) {
    // An unreadable directory (EACCES and friends) is a failed run like any
    // other: it still gets an outcome and a report.
    runError = `Catalog directory could not be read: ${error instanceof Error ? error.message : String(error)}`;
    logger.error(`❌ ${runError}`);
    outcome = 'failed';
    return finish();
  }
  if (!catalogDirExists) {
    logger.error(`❌ Catalog directory not found: ${catalogDir}`);
    if (options.cliWording !== undefined) {
      logger.error(options.cliWording.usageText);
    }
    runError = `Catalog directory not found: ${catalogDir}`;
    outcome = 'failed';
    return finish();
  }

  if (files.length === 0) {
    logger.error(`❌ No .json catalog files in ${catalogDir}`);
    runError = `No .json catalog files in ${catalogDir}`;
    outcome = 'failed';
    return finish();
  }

  logger.info(`📂 Reading catalog from: ${catalogDir} (${files.length} files)`);
  if (dryRun) {
    logger.info('🧪 DRY RUN — every write is attempted and then rolled back. Nothing is committed.');
  }

  // Everything from here on touches the database, so it is wrapped in one
  // try/catch/finally: any throw (DB unreachable, the lock check failing
  // mid-run, a board's transaction failing) lands in the catch below, the
  // finally always attempts to close a connection this run opened, and
  // finish() always runs afterward.
  let client: postgres.Sql | undefined;
  try {
    if (options.daily !== undefined) {
      if (!onlyHoldsetup || !Object.hasOwn(HOLDSETUP_TO_LAYOUT, onlyHoldsetup)) {
        throw new Error('Unknown daily holdsetup');
      }
      files = dailyInputFiles(options.daily, onlyHoldsetup, dryRun, catalogDir, files);
    }
    client = openConnection(options, logger);
    const db = drizzle(client);

    const lockResult = await acquireCatalogImportLock(db);
    if (!lockResult.acquired) {
      runError = `Another MoonBoard catalog import already holds the run lock (advisory key ${MOONBOARD_CATALOG_IMPORT_LOCK_KEY})`;
      outcome = 'lock-busy';
      logger.error(`❌ ${runError}. Exiting without touching data.`);
    } else {
      const lockBackendPid = lockResult.backendPid;

      try {
        const existing = await buildExistingIndex(
          client,
          db,
          logger,
          options.daily && onlyHoldsetup ? HOLDSETUP_TO_LAYOUT[onlyHoldsetup] : undefined,
        );

        // Read once: the variant rule only looks at rows that existed before this run.
        const variantFacts = await loadCatalogVariantFacts(db, existing.canonicalByAlias, {
          aliasNewVariants: options.daily !== undefined || options.aliasMethodVariants === true,
        });
        for (const file of files) {
          // Set as the very first thing for this file — before even reading
          // it — and cleared on every "not actually this file's problem" exit
          // (skipped, filtered out) or clean completion below. A missing,
          // truncated, or malformed catalog file is exactly the kind of
          // failure this exists to name: readFileSync/JSON.parse throwing
          // must still land on the right file in the report, not blame
          // whichever file happened to run before it.
          failedFile = file;

          const raw = fs.readFileSync(path.join(catalogDir, file), 'utf-8');
          const dump: MoonBoardCatalogFile = JSON.parse(raw);
          const layoutId = HOLDSETUP_TO_LAYOUT[dump.holdsetup];
          if (options.daily && dump.holdsetup !== onlyHoldsetup) {
            throw new Error('Daily setup changed');
          }
          if (!layoutId) {
            logger.warn(`⚠️  ${file}: unknown holdsetup ${dump.holdsetup}, skipping`);
            failedFile = undefined; // a skip, not a failure
            continue;
          }
          if (onlyHoldsetup !== undefined && dump.holdsetup !== onlyHoldsetup) {
            failedFile = undefined; // filtered out by holdsetup, not a failure
            continue;
          }

          // Cheap early check: skip the (potentially large) staging work below
          // entirely if the lock is already known lost. This alone is NOT
          // sufficient — a session drop between this check and the
          // transaction opening below would let postgres.js reconnect for
          // db.transaction() on a backend that never held the lock, and this
          // check would have nothing left to say about it. The authoritative
          // check is the one taken on `tx` as the transaction's first
          // statement, below.
          const preStagingLockCheck = await assertCatalogImportLockHeld(db, lockBackendPid);
          if (!preStagingLockCheck.ok) {
            throw new Error(`Run lock lost before importing ${file}: ${preStagingLockCheck.reason}`);
          }

          logger.info(
            `\n📖 ${file} — holdsetup ${dump.holdsetup} → layout ${layoutId}, ${dump.problems.length} problems`,
          );

          const selection = options.daily && dailySelection(options.daily, file, raw, dump, existing);
          const staging = stageCatalogBatch({
            ...selection?.observe,
            problems: dump.problems,
            layoutId,
            existingIndex: existing.index,
            existingClimbUuids: existing.climbUuids,
            canonicalByAlias: existing.canonicalByAlias,
            variantFacts,
            onWarning: (message) => logger.error(message),
          });
          logStagedBoard(logger, staging);
          const dailyBoard = selection?.select(staging);

          // Counted inside the transaction, read after it. On a dry run the
          // transaction is rolled back but this keeps its value, which is the
          // point: the rehearsal reports what a real run would change.
          let unlistedThisFile = 0;

          // One transaction per board: a crash mid-file never leaves a climb without
          // its holds/aliases, and completed boards stay committed for an idempotent
          // re-run. On a dry run it always ends in DRY_RUN_ROLLBACK.
          try {
            await db.transaction(async (tx) => {
              // The AUTHORITATIVE lock check, run on `tx` — the transaction's
              // own reserved connection — as literally the first statement.
              // The pre-staging check above runs on `db` and can pass, then a
              // session drop during (potentially slow) staging lets
              // postgres.js silently hand db.transaction() a BRAND NEW
              // backend that never held the lock; every write below would
              // then commit with no mutual exclusion at all. Checking on `tx`
              // itself closes that gap: the check and the writes are
              // guaranteed to share the same backend, because they are
              // literally the same connection.
              const txLockCheck = await assertCatalogImportLockHeld(tx, lockBackendPid);
              if (!txLockCheck.ok) {
                throw new Error(`Run lock lost inside the board transaction for ${file}: ${txLockCheck.reason}`);
              }

              if (dailyBoard) {
                dailyResult = await writeDailyBoard(tx, dailyBoard, layoutId, options.daily?.expectedDigest);
                unlistedThisFile = dailyResult.written.unlisted;
              } else {
                unlistedThisFile = await writeCatalogBoard(tx, staging);
              }

              if (dryRun) {
                throw DRY_RUN_ROLLBACK;
              }
            });
          } catch (error) {
            // A dry run always lands here. Anything else is a real failure.
            if (error !== DRY_RUN_ROLLBACK) {
              throw error;
            }
          }

          // Recorded before anything else can throw: this board is committed,
          // so its counters and new climbs must reach the report and the caller.
          const { climbs, stats, holds, counters } = staging;
          const boardCounters: CatalogRunCounters = {
            problems: dump.problems.length,
            matched: counters.matched,
            inserted: counters.inserted,
            climbs: climbs.length,
            stats: stats.length,
            holds: holds.length,
            skippedProblems: counters.skippedProblems,
            skippedAmbiguous: counters.skippedAmbiguous,
            skippedDrifted: counters.skippedDrifted,
            skippedHijacked: counters.skippedHijacked,
            aliasedVariants: counters.aliasedVariants,
            foldedInBatch: counters.foldedInBatch,
            sharedClimbInBatch: counters.sharedClimbInBatch,
            withdrawn: counters.withdrawn,
            withdrawnWithClimbs: counters.withdrawnWithClimbs,
            unlisted: unlistedThisFile,
          };
          addBoardCounters(totals, boardCounters);
          boards.push({ holdsetup: dump.holdsetup, layoutId, file, ...boardCounters });
          // New = not among the catalog climbs indexed before the run. Catalog
          // uuids are namespace-derived, so they never collide with a user climb.
          for (const climb of dailyBoard?.staging.climbs ?? climbs) {
            if (!existing.climbUuids.has(climb.uuid)) {
              insertedClimbUuids.push(climb.uuid);
            }
          }
          failedFile = undefined; // this board completed cleanly
          logger.info(
            `   ✓ climbs ${climbs.length}, stats ${stats.length}, holds ${holds.length}` +
              `, unlisted ${unlistedThisFile}`,
          );
        }

        logCatalogRunSummary(logger, totals, dryRun);
      } catch (error) {
        runError = error instanceof Error ? error.message : String(error);
        logger.error('❌ Import failed:', error);
        outcome = 'failed';
      } finally {
        // Released on every path — success, dry-run rollback, or failure — so
        // a crash never leaves the next run permanently locked out. Wrapped so
        // a dropped connection here (the lock check above already caught a
        // silent reconnect; this is for one that happens after the last
        // commit, on the way out) cannot turn a completed import into
        // something that looks unreleased, or throw away the report this
        // function is about to write.
        try {
          await releaseCatalogImportLock(db);
        } catch (releaseError) {
          logger.error('⚠️  Failed to release the run lock (log only):', releaseError);
        }
      }
    }
  } catch (error) {
    // Anything before or around the lock dance itself lands here: the
    // database URL failing to resolve, the database being unreachable, etc.
    runError = runError ?? (error instanceof Error ? error.message : String(error));
    logger.error('❌ Import failed:', error);
    if (outcome === 'completed') {
      outcome = 'failed';
    }
  } finally {
    if (client !== undefined) {
      try {
        await client.end();
      } catch (endError) {
        logger.error('⚠️  Failed to close the database connection (log only):', endError);
      }
    }
  }

  return finish();
}
