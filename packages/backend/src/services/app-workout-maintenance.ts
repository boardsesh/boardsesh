import type { PgBoss } from 'pg-boss';
import { APP_WORKOUT_EXPIRY_QUEUE, SESSION_INACTIVITY_QUEUE } from '@boardsesh/db/job-queue-schema';
import { db, type Database } from '../db/client';
import { readPartnerOAuthMode } from '../auth/partner/mode';
import type { PartnerDatabase } from '../auth/partner/tables';
import { readPartnerWorkoutRetention } from './public-api/limits-mode';
import { appWorkoutMaintenanceMayHaveMore, expireAppWorkoutBatch } from './public-api/workout-lifecycle';
import { roomManager } from './room-manager';

/**
 * How long one run keeps taking batches. Well inside the queue's 300-second
 * expiry, and the next run starts a minute later, so a backlog drains at up to
 * thousands of rows a minute instead of the one batch a run used to take.
 */
export const APP_WORKOUT_MAINTENANCE_BUDGET_MS = 30_000;

/** Retention scrubs stored text, so it needs its own switch and a live partner API. */
export function appWorkoutRetentionEnabled(): boolean {
  const mode = readPartnerOAuthMode();
  return readPartnerWorkoutRetention() && mode !== 'off' && mode !== 'hold';
}

/** Batches, each in its own short transaction, until one comes back short or the budget runs out. */
export async function runAppWorkoutMaintenance(
  database: Database = db,
  budgetMs = APP_WORKOUT_MAINTENANCE_BUDGET_MS,
): Promise<number> {
  const deadline = Date.now() + budgetMs;
  const retention = appWorkoutRetentionEnabled();
  let batches = 0;
  for (;;) {
    const batch = await database.transaction((tx) =>
      expireAppWorkoutBatch(tx as unknown as PartnerDatabase, new Date(), { retention }),
    );
    batches += 1;
    if (!appWorkoutMaintenanceMayHaveMore(batch) || Date.now() >= deadline) {
      return batches;
    }
  }
}

export async function startAppWorkoutMaintenance(boss: PgBoss): Promise<void> {
  await boss.schedule(APP_WORKOUT_EXPIRY_QUEUE, '* * * * *', null, { tz: 'UTC' });
  await boss.work(APP_WORKOUT_EXPIRY_QUEUE, async () => {
    try {
      await runAppWorkoutMaintenance();
    } catch {
      throw new Error('APP_WORKOUT_EXPIRY_FAILED');
    }
  });
}

/** Register independently: workout maintenance failures must not stop session closure. */
export async function startSessionInactivityMaintenance(boss: PgBoss): Promise<void> {
  await boss.schedule(SESSION_INACTIVITY_QUEUE, '* * * * *', null, { tz: 'UTC' });
  await boss.work(SESSION_INACTIVITY_QUEUE, async () => {
    try {
      await roomManager.runInactivitySweep();
    } catch {
      throw new Error('SESSION_INACTIVITY_FAILED');
    }
  });
}
