import { z } from 'zod';
import { runRefreshClimbTrending } from '@boardsesh/db/jobs';
import { fencedTransact, jobLogger } from './batch-job';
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
    // 14 weekly snapshots per app board into board_climb_ascent_days.
    expireInSeconds: 3600,
    retryLimit: 2,
    retryDelay: 300,
    retryBackoff: true,
    retryDelayMax: 900,
    deadlineSeconds: 72_000,
    // The longest batch is the backfill's first Kilter snapshot, a few hundred
    // thousand inserts. Unmeasured in production, so the window is wide.
    heartbeatSeconds: 300,
  },
  payload,
  singletonKey: () => 'nightly',
  // Off until the first run, started by hand, has been checked (docs/data/trending.md).
  scheduleSwitch: 'CLIMB_TRENDING_SCHEDULE',
  schedules: [{ key: 'nightly', cron: '50 6 * * *', fanOut: async () => [{ payload: {} }] }],
  async execute(context) {
    await runRefreshClimbTrending({
      db: context.database,
      signal: context.signal,
      transact: fencedTransact(context),
      log: jobLogger(context),
    });
  },
};
