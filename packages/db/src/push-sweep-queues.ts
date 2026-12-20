/**
 * The backend's product push sweeps: pg-boss queues the migrator creates
 * (job-queue-schema.ts) and the backend schedules and works. Each sweep is
 * `exclusive` (one job queued or running), so overlapping cron ticks collapse,
 * and each keeps its own once-only mark, so a retried run sends nothing twice.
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

/** Both sweeps stop well inside the 240 s expiry; one retry after a minute. */
export const PUSH_SWEEP_QUEUE_OPTIONS = {
  policy: 'exclusive',
  expireInSeconds: 240,
  retryLimit: 1,
  retryDelay: 60,
} as const;
