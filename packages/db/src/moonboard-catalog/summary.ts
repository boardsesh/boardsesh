import type { CatalogBatchStaging } from './batch.js';
import type { CatalogImportLogger } from './logger.js';
import { formatUnmappedMoonBoardGrades } from './moonboard-helpers.js';
import type { CatalogRunCounters } from './report.js';

// =============================================================================
// The catalog importer's operator-facing log lines
// =============================================================================
// Kept apart from the run itself so import.ts reads as control flow. The text
// is the CLI's output; change it here and the documented runbook output
// changes with it.
// =============================================================================

/** The per-board staging summary, printed before the board's transaction opens. */
export function logStagedBoard(logger: CatalogImportLogger, staging: CatalogBatchStaging): void {
  const { counters, withdrawnClimbUuids, withdrawnSamples, unmappedGrades } = staging;
  logger.info(
    `   ${counters.matched} matched existing, ${counters.inserted} new; ` +
      `${counters.foldedInBatch} folded onto an earlier same-holds problem; ` +
      `${counters.skippedProblems} problems skipped, ` +
      `${counters.skippedAmbiguous} skipped as ambiguous (duplicate listed rows), ` +
      `${counters.skippedDrifted} skipped as drifted (holds changed under an imported climb), ` +
      `${counters.skippedHijacked} skipped to protect climb rows a merge would repoint, ` +
      `${counters.aliasedVariants} method variants of a listed twin; ` +
      `${counters.withdrawn} withdrawn upstream (${withdrawnClimbUuids.length} climbs to unlist)`,
  );
  if (withdrawnSamples.length > 0) {
    logger.info('   Withdrawn upstream (first few):');
    for (const sample of withdrawnSamples) {
      logger.info(`     ${sample.problemId} "${sample.name}" → ${sample.climbUuids.join(', ')}`);
    }
  }
  if (unmappedGrades.size > 0) {
    logger.warn(
      `   ⚠️  Unmapped MoonBoard grades, imported with a NULL grade — add them to MOONBOARD_GRADE_TO_DIFFICULTY: ${formatUnmappedMoonBoardGrades(unmappedGrades)}`,
    );
  }
}

/** The end-of-run totals and the reconciliation an operator reads to spot a silent drop. */
export function logCatalogRunSummary(logger: CatalogImportLogger, totals: CatalogRunCounters, dryRun: boolean): void {
  logger.info(dryRun ? '\n🧪 Dry run completed — nothing was committed.' : '\n✅ Import completed!');
  logger.info(`   Matched existing: ${totals.matched}`);
  logger.info(`   Newly inserted:   ${totals.inserted}`);
  logger.info(`   Climbs upserted:  ${totals.climbs}`);
  logger.info(`   Stats upserted:   ${totals.stats}`);
  logger.info(`   Holds upserted:   ${totals.holds}`);
  logger.info(`   Problems skipped: ${totals.skippedProblems}`);
  logger.info(
    `   Method variants: ${totals.aliasedVariants} (same holds as a listed twin, nothing of their own written)`,
  );
  logger.info(
    `   Withdrawn:        ${totals.withdrawn} upstream, ${totals.withdrawnWithClimbs} of them own climb rows, ` +
      `${totals.unlisted} climbs unlisted`,
  );

  // Every problem in the capture takes exactly one of these paths. Printing
  // the reconciliation — rather than leaving an operator to add it up — is how
  // a silent drop becomes visible instead of looking like a rounding error.
  const accountedFor =
    totals.matched +
    totals.inserted +
    totals.sharedClimbInBatch +
    totals.skippedProblems +
    totals.skippedAmbiguous +
    totals.skippedDrifted +
    totals.skippedHijacked +
    totals.aliasedVariants;
  logger.info(
    `   Shared a climb:   ${totals.sharedClimbInBatch} problems collapsed onto another problem's climb ` +
      `(${totals.foldedInBatch} of them brand new); their ids still resolve to it`,
  );
  if (accountedFor === totals.problems) {
    logger.info(`   Accounted for:    ${accountedFor}/${totals.problems} problems ✓`);
  } else {
    logger.error(
      `   ⚠️  Accounting mismatch: ${accountedFor} of ${totals.problems} problems accounted for ` +
        `(${totals.problems - accountedFor} unexplained). Every problem should land in exactly one counter — ` +
        `a gap means a code path is dropping problems without saying so.`,
    );
  }
  if (totals.foldedInBatch > 0) {
    logger.info(
      `   Folded in batch:  ${totals.foldedInBatch} — problems that share their holds with an earlier problem in ` +
        `the same file and were collapsed onto it; both problem ids still resolve to the surviving climb.`,
    );
  }
  if (totals.skippedAmbiguous > 0) {
    logger.error(
      `   ⚠️  Problems skipped as ambiguous: ${totals.skippedAmbiguous} — several listed rows share their holds. ` +
        `If this database predates the moonboard_angle_dedup_backfill migration (#3849), run it and re-run this import to pick ` +
        `these up. If it's already migrated, these are cross-problem duplicate groups the dedup migration left alone on purpose ` +
        `and they need deduping by hand.`,
    );
  }
  if (totals.skippedDrifted > 0) {
    logger.error(
      `   ⚠️  Problems skipped as drifted: ${totals.skippedDrifted} — their holds no longer match the climb rows ` +
        `they already own, so inserting would duplicate the climb and redirect the old rows' ticks. Reconcile ` +
        `those rows by hand, then re-run this import.`,
    );
  }
  if (totals.skippedHijacked > 0) {
    logger.error(
      `   ⚠️  Problems skipped to protect existing rows: ${totals.skippedHijacked} — their holds matched one climb ` +
        `while the problem owns other climb rows that do not redirect to it, so merging would move their resolution ` +
        `(and their ticks') to the matched climb. Reconcile them by hand, then re-run this import.`,
    );
  }
}
