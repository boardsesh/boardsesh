/**
 * The contribution points worker (#8409): the one writer of the
 * `contribution_*` tables. It tails `logbook_changes` and drains
 * `contribution_dirty` on a one-minute cron. The migrator creates the queue
 * (job-queue-schema.ts); the backend schedules and works it.
 */
export const CONTRIBUTION_POINTS_QUEUE = 'contribution-points';

/**
 * `exclusive`: one job queued or running across every replica, so the
 * one-minute cron never starts a second writer beside a live one. A run stops
 * starting work after 25 minutes, under the 30-minute expiry. One retry after a
 * minute; the next cron tick covers anything a failed run left, because the
 * cursor only moves in the transaction that writes the ledger.
 *
 * `deleteAfterSeconds` keeps completed jobs 1 day, like the other once-a-minute
 * crons (`CRON_JOB_DELETE_AFTER_SECONDS` in job-queue-schema.ts, which this
 * module cannot import without a cycle).
 */
export const CONTRIBUTION_POINTS_QUEUE_OPTIONS = {
  policy: 'exclusive',
  expireInSeconds: 30 * 60,
  retryLimit: 1,
  retryDelay: 60,
  deleteAfterSeconds: 24 * 60 * 60,
} as const;

/** Spread into the migrator's queue loop. */
export const CONTRIBUTION_POINTS_QUEUES = [[CONTRIBUTION_POINTS_QUEUE, CONTRIBUTION_POINTS_QUEUE_OPTIONS]] as const;
