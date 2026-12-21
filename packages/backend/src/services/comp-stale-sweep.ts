import { and, asc, eq, inArray, lt, ne } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow } from '@boardsesh/db/schema';
import { COMP_STALE_SWEEP_QUEUE } from '@boardsesh/db/job-queue-schema';
import { db } from '../db/client';
import { endCategoryMove } from '../graphql/resolvers/comps/control-moves';
import { applyControlMove, lockCategoryForControl } from '../graphql/resolvers/comps/control-mutations';
import { notifyCompChanged } from '../graphql/resolvers/comps/live-publish';
import { logger } from '../utils/logger';
import { isGymCompsEnabled } from './gym-comps-flag';

/**
 * The stale comp sweep (docs/product/gym-comps.md, "When nobody ends a
 * category"): every five minutes, end any category left live or paused for an
 * hour with no score event and no control move, then publish the snapshot so
 * the kiosk stops showing a comp nobody is running. A host can reopen it.
 *
 * "No activity" is the category's `updated_at`: every accepted score batch and
 * every control move stamps it; check-ins do not. Each category ends in its
 * own transaction, through the same move a host makes, after the rows are
 * locked and the staleness read again, so a judge scoring at that moment wins.
 * Does nothing while the `gym-comps` flag is off.
 */

export const COMP_STALE_SWEEP_CRON = '*/5 * * * *';
export const COMP_STALE_AFTER_MS = 60 * 60 * 1000;
/** Categories one run ends at most; the next run takes the rest. */
const COMP_STALE_SWEEP_BATCH = 100;

const RUNNING_STATUSES: CompCategoryRow['status'][] = ['live', 'paused'];

export type CompStaleSweepResult = { ended: number; failures: number };

async function endIfStale(categoryUuid: string, cutoff: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const locked = await lockCategoryForControl(tx, categoryUuid, null);
    if (!RUNNING_STATUSES.includes(locked.category.status) || locked.category.updatedAt >= cutoff) {
      return false;
    }
    await applyControlMove(tx, locked, endCategoryMove, null);
    return true;
  });
}

export async function runCompStaleSweep(now: Date = new Date()): Promise<CompStaleSweepResult> {
  const result: CompStaleSweepResult = { ended: 0, failures: 0 };
  if (!(await isGymCompsEnabled())) {
    return result;
  }
  const cutoff = new Date(now.getTime() - COMP_STALE_AFTER_MS);
  const stale = await db
    .select({ uuid: dbSchema.compCategories.uuid, compId: dbSchema.compCategories.compId })
    .from(dbSchema.compCategories)
    .innerJoin(dbSchema.comps, eq(dbSchema.comps.id, dbSchema.compCategories.compId))
    .where(
      and(
        inArray(dbSchema.compCategories.status, RUNNING_STATUSES),
        lt(dbSchema.compCategories.updatedAt, cutoff),
        // A cancelled comp shows nowhere and refuses control moves.
        ne(dbSchema.comps.status, 'cancelled'),
      ),
    )
    .orderBy(asc(dbSchema.compCategories.updatedAt))
    .limit(COMP_STALE_SWEEP_BATCH);
  for (const category of stale) {
    try {
      if (await endIfStale(category.uuid, cutoff)) {
        result.ended += 1;
        await notifyCompChanged(category.compId);
      }
    } catch (error) {
      result.failures += 1;
      logger.warn('[CompStaleSweep] Could not end a stale category', {
        categoryUuid: category.uuid,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}

export async function startCompStaleSweep(boss: PgBoss): Promise<void> {
  await boss.schedule(COMP_STALE_SWEEP_QUEUE, COMP_STALE_SWEEP_CRON, null, { tz: 'UTC' });
  await boss.work(COMP_STALE_SWEEP_QUEUE, async () => {
    const result = await runCompStaleSweep();
    if (result.ended + result.failures > 0) {
      logger.info('[CompStaleSweep] Sweep', result);
    }
  });
}
