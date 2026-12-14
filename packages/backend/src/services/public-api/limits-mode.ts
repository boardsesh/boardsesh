import { logger } from '../../utils/logger';

/**
 * `PARTNER_API_LIMITS_MODE`: how the partner API applies the limits added for
 * open registration. It covers the per-app and per-connection turns for heavy
 * reads, the per-app and per-connection workout body slots, the size-scaled
 * body deadline (otherwise 5 seconds), and both daily workout creation limits;
 * every other bound is always on.
 *
 * - `off`: none of them is counted, including the per-climber daily workout
 *   limit. This is the escape hatch for that limit.
 * - `observe` (the default): everything is counted and nothing is refused or
 *   delayed, except the per-climber daily workout limit, which refuses as in
 *   `enforce` (owner decision, 2026-12-07). What the others would have
 *   refused is logged, once a minute per app and limit.
 * - `enforce`: refused as documented.
 *
 * Read on every call, like `PARTNER_OAUTH_MODE`, so tests and a restart with a
 * new value take effect without other changes.
 */
export type PartnerApiLimitsMode = 'off' | 'observe' | 'enforce';

const MODES: readonly PartnerApiLimitsMode[] = ['off', 'observe', 'enforce'];

export function readPartnerApiLimitsMode(environment: NodeJS.ProcessEnv = process.env): PartnerApiLimitsMode {
  const configured = environment.PARTNER_API_LIMITS_MODE?.trim().toLowerCase();
  return MODES.find((mode) => mode === configured) ?? 'observe';
}

/**
 * `PARTNER_WORKOUT_RETENTION`: `on` lets the maintenance job remove the text
 * of workouts that stopped without running, 7 days after they stopped. Off
 * (the default, and any other value) until the owner decides; it never runs
 * while `PARTNER_OAUTH_MODE` is `hold` or `off` either (the job checks).
 */
export function readPartnerWorkoutRetention(environment: NodeJS.ProcessEnv = process.env): boolean {
  return environment.PARTNER_WORKOUT_RETENTION?.trim().toLowerCase() === 'on';
}

/**
 * The limits that follow `PARTNER_API_LIMITS_MODE` exactly, as they appear in
 * `observe` logs. The per-climber daily workout limit is not one of them: it
 * refuses in `observe` and `enforce` alike, so it never logs a "would refuse"
 * line, and only `off` turns it off.
 */
export type PartnerApiLimitName =
  | 'heavy_reads_per_app'
  | 'heavy_reads_per_connection'
  | 'workout_bodies_per_app'
  | 'workout_bodies_per_connection'
  | 'workout_body_deadline'
  | 'workouts_per_app_per_day';

const OBSERVATION_INTERVAL_MS = 60_000;
/** One entry per app and limit that went over in the last minute; old entries are dropped as they are replaced. */
const lastObservation = new Map<string, { loggedAt: number; suppressed: number }>();

/**
 * Logs that `limit` would have refused this app's request, at most once a
 * minute per app and limit, with how many more went unlogged since. Counts and
 * the app's client id only: never a token, a climber or a request body.
 */
export function observePartnerLimit(
  clientId: string,
  limit: PartnerApiLimitName,
  counts: Record<string, number>,
  now = Date.now(),
): void {
  const key = `${clientId}\u0000${limit}`;
  const previous = lastObservation.get(key);
  if (previous && now - previous.loggedAt < OBSERVATION_INTERVAL_MS) {
    previous.suppressed += 1;
    return;
  }
  lastObservation.delete(key);
  lastObservation.set(key, { loggedAt: now, suppressed: 0 });
  // Bounded: an entry older than the interval is never needed again.
  for (const [oldKey, entry] of lastObservation) {
    if (now - entry.loggedAt < OBSERVATION_INTERVAL_MS) {
      break;
    }
    lastObservation.delete(oldKey);
  }
  logger.info('Partner API limit would refuse', {
    ...counts,
    clientId,
    limit,
    unloggedSinceLast: previous?.suppressed ?? 0,
  });
}
