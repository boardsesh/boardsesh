import { queueBoardStatsPublish } from '../../graphql/resolvers/board-presence/stats';
import { invalidateRecentBetaLinksCache } from '../../graphql/resolvers/beta-videos/queries';
import { recomputeClimbStatsNow } from '../../graphql/resolvers/ticks/debounced-climb-stats-publisher';
import { logger } from '../../utils/logger';
import { isGymCompsEnabled } from '../gym-comps-flag';
import { applyCompTicksForUser } from './apply';
import { planCompCategoryLogbook, type PlannedCompTick } from './plan';

/**
 * The comp logbook writer (docs/product/gym-comps.md, "Logbook ticks"): puts a
 * finished category's results into the logbooks of the climbers who joined or
 * claimed an entry. Joining a comp is the climber's consent for its judges to
 * log their goes.
 *
 * Runs from the `comp-logbook-write` job (queue.ts) after a category ends (by
 * the host or the stale sweep), is published, has a go voided while finished,
 * or has an entry claimed once it is over. Idempotent: a second run over the
 * same results writes nothing, and a run after a reopen updates the same rows
 * and removes ticks that no longer count. It never writes over a tick the
 * climber edited and never brings back one they deleted.
 *
 * Each climber is written in their own transaction, in user-id order, so one
 * climber's failure leaves the others written; the job's retry finishes the rest.
 */

export type CompLogbookWriteSummary = {
  skipped: boolean;
  climbers: number;
  inserted: number;
  updated: number;
  removed: number;
  keptByClimber: number;
  /** Climbers whose transaction failed. The job throws after the rest, so pg-boss retries. */
  failed: number;
};

const SKIPPED: CompLogbookWriteSummary = {
  skipped: true,
  climbers: 0,
  inserted: 0,
  updated: 0,
  removed: 0,
  keptByClimber: 0,
  failed: 0,
};

export async function writeCompCategoryLogbook(categoryUuid: string): Promise<CompLogbookWriteSummary> {
  if (!(await isGymCompsEnabled())) {
    return SKIPPED;
  }
  const plan = await planCompCategoryLogbook(categoryUuid);
  if (!plan) {
    return SKIPPED;
  }
  const ticksByUser = new Map<string, PlannedCompTick[]>();
  for (const tick of plan.ticks) {
    ticksByUser.set(tick.userId, [...(ticksByUser.get(tick.userId) ?? []), tick]);
  }
  const summary: CompLogbookWriteSummary = { ...SKIPPED, skipped: false };
  const statsKeys = new Map<string, { boardType: string; climbUuid: string; angle: number }>();
  const boards = new Map<number, string>();
  let detachedBetaLinks = false;
  // Lexicographic user order: the order user-tick-mutation-lock.ts asks of a writer spanning climbers.
  for (const userId of [...plan.entrantIdsByUser.keys()].sort()) {
    let result: Awaited<ReturnType<typeof applyCompTicksForUser>>;
    try {
      result = await applyCompTicksForUser(userId, plan.entrantIdsByUser.get(userId)!, ticksByUser.get(userId) ?? []);
    } catch (error) {
      summary.failed += 1;
      logger.warn("[CompLogbook] Could not write a climber's ticks", {
        categoryUuid,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    summary.climbers += 1;
    summary.inserted += result.inserted;
    summary.updated += result.updated;
    summary.removed += result.removed;
    summary.keptByClimber += result.keptByClimber;
    detachedBetaLinks ||= result.detachedBetaLinks;
    for (const key of result.statsKeys) {
      statsKeys.set(`${key.boardType}|${key.climbUuid}|${key.angle}`, key);
    }
    for (const { boardId, boardType } of result.boardIds) {
      boards.set(boardId, boardType);
    }
  }
  // After every commit, as saveTick does: ascent counts first, then the board's live stats.
  for (const { boardType, climbUuid, angle } of statsKeys.values()) {
    await recomputeClimbStatsNow(boardType, climbUuid, angle);
  }
  for (const [boardId, boardType] of boards) {
    queueBoardStatsPublish(boardId, boardType);
  }
  if (detachedBetaLinks) {
    invalidateRecentBetaLinksCache().catch((error: unknown) => {
      logger.error('[CompLogbook] recent-beta-links cache invalidation failed', { error });
    });
  }
  return summary;
}
