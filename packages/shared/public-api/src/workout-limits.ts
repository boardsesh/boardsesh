/**
 * Workout limits an app can hit, published in docs/integrations/partner-api.md
 * section 6 and the OpenAPI document. Each sits far above what a training app
 * plans for a climber: one or two workouts a day.
 */

/**
 * A stored workout spec, as UTF-8 JSON after unknown fields are dropped. A
 * plan at every documented text maximum is about 17 KB in English and about
 * 46 KB in Chinese or Hindi (three bytes a character) with ASCII references;
 * the 64 KB body cap alone let one stored row reach about 53 KB.
 */
export const WORKOUT_SPEC_MAX_BYTES = 49_152;

/** Workouts one app may create for one climber in any 24 hours. */
export const WORKOUTS_PER_CLIMBER_PER_DAY = 50;

/**
 * The floor of what one app may create across all its climbers in any 24
 * hours. An app whose connection cap allows more climbers gets
 * {@link WORKOUTS_PER_CONNECTION_SLOT_PER_DAY} for each.
 */
export const WORKOUTS_PER_APP_PER_DAY = 2_000;

/** Per climber an app may have connected at once, toward its 24-hour limit: a week of workouts and one more. */
export const WORKOUTS_PER_CONNECTION_SLOT_PER_DAY = 8;

/**
 * Days a cancelled, expired or unstarted revoked workout keeps its text after
 * it stops. Then, while `PARTNER_WORKOUT_RETENTION` is on, its notes and each
 * block's label, instructions and externalRef are removed. The row stays:
 * reads still answer, and its externalRef stays taken. Workouts that ran in a
 * session are never touched, so their results stay.
 */
export const FINISHED_WORKOUT_RETENTION_DAYS = 7;

/**
 * Ticks one workout's results, or one session's workout, may hold. A board
 * session's whole queue is 500 visits, so a real workout stays far below.
 */
export const WORKOUT_RESULT_MAX_TICKS = 2_000;

/** Workout ticks one session request or logbook page may read across all its sessions. */
export const SESSION_WORKOUT_TICKS_PER_READ = 20_000;

/** The UTF-8 size of a spec as Boardsesh stores it. */
export function workoutSpecBytes(spec: unknown): number {
  return new TextEncoder().encode(JSON.stringify(spec)).length;
}
