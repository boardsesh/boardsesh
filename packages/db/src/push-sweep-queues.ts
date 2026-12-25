/**
 * The backend's product sweeps, and at the end the comp logbook writer and the
 * removal of a deleted account's profile picture: pg-boss queues the migrator
 * creates (job-queue-schema.ts) and the backend schedules and works. Each sweep
 * is `exclusive` (one job queued or running), so overlapping cron ticks collapse.
 * The push sweeps keep their own once-only marks, so a retried run sends
 * nothing twice; the comp sweep reads what is due, so a retry ends nothing twice.
 */

/**
 * The five-minute logbook arrival sweep (services/logbook-import/arrival-sweep.ts),
 * which sends "Your {Brand} logbook is in" once per climber and brand. The next
 * run covers anything a failed one left.
 */
export const LOGBOOK_ARRIVAL_SWEEP_QUEUE = 'logbook-arrival-sweep';

/**
 * The year recap push (services/year-recap-push/sweep.ts): "Your {year} on the
 * wall is ready", once per climber and recap year, in December and January.
 */
export const YEAR_RECAP_PUSH_QUEUE = 'year-recap-push';

/**
 * The five-minute stale comp sweep (services/comp-stale-sweep.ts): ends a comp
 * category left live or paused for an hour with no score and no host move.
 */
export const COMP_STALE_SWEEP_QUEUE = 'comp-stale-sweep';

/** Reconcile votes from the independent MoonBoard importer every five minutes. */
export const MOONBOARD_OPINION_REPAIR_QUEUE = 'moonboard-opinion-repair';

/** Remove private video files after account deletion and abandoned uploads. */
export const HOSTED_BETA_CLEANUP_QUEUE = 'hosted-beta-cleanup';

/** The referral progress sweep (backend services/referrals/sweep.ts). */
export const REFERRAL_SWEEP_QUEUE = 'referral-progress';

/** Every queue here, created with PUSH_SWEEP_QUEUE_OPTIONS. */
export const PRODUCT_SWEEP_QUEUES = [
  LOGBOOK_ARRIVAL_SWEEP_QUEUE,
  MOONBOARD_OPINION_REPAIR_QUEUE,
  REFERRAL_SWEEP_QUEUE,
  YEAR_RECAP_PUSH_QUEUE,
  COMP_STALE_SWEEP_QUEUE,
  HOSTED_BETA_CLEANUP_QUEUE,
] as const;

/** Every sweep stops well inside the 240 s expiry; one retry after a minute. */
export const PUSH_SWEEP_QUEUE_OPTIONS = {
  policy: 'exclusive',
  expireInSeconds: 240,
  retryLimit: 1,
  retryDelay: 60,
} as const;

/**
 * The comp logbook writer (backend services/comp-logbook): one job per change
 * to a comp category's results, keyed by the category uuid, that writes them to
 * its competitors' logbooks (docs/product/gym-comps.md). `singleton` runs one
 * job per category at a time and keeps every job queued behind it. Each job
 * plans from the state at its own start, and it was queued inside the
 * transaction that changed the results, so the last job always sees the last
 * change. `stately` would drop a job while one waits, and the waiting one can
 * start before the dropping transaction commits. The writer is idempotent, so
 * extra jobs and retries write nothing twice.
 */
export const COMP_LOGBOOK_QUEUE = 'comp-logbook-write';

/** A category's write is a few hundred rows at most; retries back off from 30 s. */
export const COMP_LOGBOOK_QUEUE_OPTIONS = {
  policy: 'singleton',
  expireInSeconds: 300,
  retryLimit: 5,
  retryDelay: 30,
  retryBackoff: true,
} as const;

/**
 * Deletes the profile picture of a deleted account (backend
 * services/account-picture-removal.ts): one job per account, queued in the
 * transaction that deletes it.
 */
export const ACCOUNT_PICTURE_REMOVAL_QUEUE = 'account-picture-removal';

/**
 * Once the account is gone this job is the only record of its picture, so it
 * keeps trying for long: twenty retries, a minute apart at first, doubling with
 * jitter up to a day, take about 11 days. That has to stay under
 * `retentionSeconds`: pg-boss drops a waiting job that long after its start,
 * retries included. A finished or failed job is kept 7 days, so an operator can
 * retry a failed one.
 */
export const ACCOUNT_PICTURE_REMOVAL_QUEUE_OPTIONS = {
  policy: 'standard',
  retryLimit: 20,
  retryDelay: 60,
  retryBackoff: true,
  retryDelayMax: 24 * 60 * 60,
  expireInSeconds: 120,
  retentionSeconds: 14 * 24 * 60 * 60,
  deleteAfterSeconds: 7 * 24 * 60 * 60,
} as const;

/** Every queue here with the options the migrator creates it with. */
export const PRODUCT_QUEUES = [
  ...PRODUCT_SWEEP_QUEUES.map((queue) => [queue, PUSH_SWEEP_QUEUE_OPTIONS] as const),
  [COMP_LOGBOOK_QUEUE, COMP_LOGBOOK_QUEUE_OPTIONS] as const,
  [ACCOUNT_PICTURE_REMOVAL_QUEUE, ACCOUNT_PICTURE_REMOVAL_QUEUE_OPTIONS] as const,
];
