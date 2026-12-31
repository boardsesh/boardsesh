import { z } from 'zod';
import { runRefreshClimbTrending } from '@boardsesh/db/jobs';
import { fencedTransact, jobLogger } from './batch-job';
import { boundedErrorFields } from './job-logging';
import type { BackgroundJobFamilyModule } from './types';

const payload = z.object({}).strict();

/**
 * Nightly rising climbs per board (`@boardsesh/db/jobs`, docs/data/trending.md).
 * 06:50 UTC: after `refresh-recommendations` and the grade and neighbour
 * refreshes are queued, ahead of the 07:15 snapshot export.
 */
export const refreshClimbTrendingFamily: BackgroundJobFamilyModule<z.infer<typeof payload>> = {
  name: 'refresh-climb-trending',
  roles: ['batch'],
  options: {
    // A normal night should take under a minute. The first run also folds about
    // 14 weekly snapshots per app board into board_climb_ascent_days, in several
    // hundred short batches. One that runs out of time goes on where it stopped.
    expireInSeconds: 3600,
    retryLimit: 2,
    retryDelay: 300,
    retryBackoff: true,
    retryDelayMax: 900,
    deadlineSeconds: 72_000,
    // No heartbeat lands while a write batch is open. Batches are at most 25,000
    // history ids, 2,000 stats rows on a first run, or one night's changes, and a
    // statement in one fails after 200 s. Reads get 300 s each.
    heartbeatSeconds: 300,
  },
  payload,
  singletonKey: () => 'nightly',
  // Off until the first run, started by hand, has been checked (docs/data/trending.md).
  scheduleSwitch: 'CLIMB_TRENDING_SCHEDULE',
  schedules: [{ key: 'nightly', cron: '50 6 * * *', fanOut: async () => [{ payload: {} }] }],
  async execute(context) {
    const log = jobLogger(context);
    try {
      await runRefreshClimbTrending({
        db: context.database,
        signal: context.signal,
        transact: fencedTransact(context),
        log,
      });
    } catch (error) {
      // The worker records a failed attempt without saying why. 42501 is a missing grant.
      const { errorName, sqlState } = boundedErrorFields(error);
      log.warn(`[trending] stopped: ${errorName}${sqlState ? ` (SQLSTATE ${sqlState})` : ''}`);
      throw error;
    }
  },
};
