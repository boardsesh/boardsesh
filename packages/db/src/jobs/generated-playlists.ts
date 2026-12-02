/**
 * Writing the public playlists the recommendations job generates: the cohort
 * playlists ("Crowd Favorites · Kilter Board Homewall 7x10 @ 40°") and the
 * new-benchmarks playlists. Each is keyed by a deterministic
 * `playlists.generated_recommendation` and owned by the recommendations system
 * user.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { playlists, playlistClimbs, playlistOwnership } from '../schema/app/playlists';
import { refreshPlaylistGradeSummariesFor } from '../queries/playlists/grade-summaries';
import { RECOMMENDATIONS_USER_ID } from '../queries/system-accounts';
import type { JobDatabase, JobLogger } from './types';

/**
 * A bounded description of a failed band recompute: the error's class (the
 * driver's, under drizzle's wrapper) and its SQLSTATE. Drizzle puts the whole
 * statement and its parameters in `message`, which a job log must never carry
 * (`JobLogger`), so the message is never read.
 */
export function describeBandFailure(error: unknown): string {
  const cause: unknown = error instanceof Error && error.cause !== undefined ? error.cause : error;
  const name =
    cause instanceof Error ? cause.constructor.name : error instanceof Error ? error.constructor.name : 'unknown error';
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string'
      ? cause.code
      : 'none';
  return `${name}, SQLSTATE ${code}`;
}

/** How long a cohort band recompute waits for its playlist's lock before leaving the band to the daily job. */
const BAND_LOCK_TIMEOUT = '5s';

/**
 * Recompute a rewritten cohort playlist's grade band inside its climb-swap
 * transaction, so it never shows yesterday's band or misses a grade filter
 * until the daily grade-summary job runs.
 *
 * Runs in its own savepoint with a bounded lock wait (the fenced transaction
 * also holds the run's ledger row, which the heartbeat needs). If anything in
 * it fails, the savepoint rolls back alone, taking the lock_timeout with it,
 * the swap still commits, and the daily job repairs the band. A band must
 * never cost the playlists.
 */
export async function refreshCohortPlaylistBand(
  transaction: JobDatabase,
  playlistId: bigint,
  name: string,
  log: JobLogger,
): Promise<void> {
  try {
    await transaction.transaction(async (savepoint) => {
      await savepoint.execute(sql.raw(`SET LOCAL lock_timeout = '${BAND_LOCK_TIMEOUT}'`));
      await refreshPlaylistGradeSummariesFor(savepoint, [playlistId]);
      // A released savepoint keeps a SET LOCAL until commit; put it back so
      // nothing after this step inherits the bounded wait.
      await savepoint.execute(sql`SET LOCAL lock_timeout TO DEFAULT`);
    });
  } catch (error) {
    log.warn(
      `[recs]   grade band for ${name} not refreshed (${describeBandFailure(error)}); the daily grade-summary job will repair it`,
      { title: 'grade band skipped' },
    );
  }
}

/** One generated playlist, as it should stand after the write. */
export type GeneratedPlaylistSpec = {
  /** The `generated_recommendation` key the upsert conflicts on. */
  key: string;
  boardType: string;
  layoutId: number;
  name: string;
  color: string;
  icon: string;
  /** In position order. Never empty: callers skip rather than publish an empty playlist. */
  climbs: ReadonlyArray<{ climbUuid: string; angle: number }>;
};

/**
 * Upsert a generated playlist and swap its climbs, inside the caller's
 * transaction, so a crash mid-swap never leaves a published playlist empty.
 * Then recompute its grade band (`refreshCohortPlaylistBand`). Returns the
 * playlist id.
 */
export async function replaceGeneratedPlaylist(
  transaction: JobDatabase,
  spec: GeneratedPlaylistSpec,
  log: JobLogger,
): Promise<bigint> {
  const { key, boardType, layoutId, name, color, icon, climbs } = spec;
  const inserted = await transaction
    .insert(playlists)
    .values({
      uuid: randomUUID(),
      boardType,
      layoutId,
      name,
      description: null,
      isPublic: true,
      color,
      icon,
      generatedRecommendation: key,
    })
    .onConflictDoUpdate({
      target: playlists.generatedRecommendation,
      set: { name, color, icon, isPublic: true, updatedAt: new Date() },
    })
    .returning({ id: playlists.id });

  const playlistId = inserted[0].id;

  await transaction
    .insert(playlistOwnership)
    .values({ playlistId, userId: RECOMMENDATIONS_USER_ID, role: 'owner' })
    .onConflictDoNothing();

  await transaction.delete(playlistClimbs).where(eq(playlistClimbs.playlistId, playlistId));
  await transaction.insert(playlistClimbs).values(
    climbs.map((climb, index) => ({
      playlistId,
      climbUuid: climb.climbUuid,
      angle: climb.angle,
      position: index,
    })),
  );

  await refreshCohortPlaylistBand(transaction, playlistId, name, log);
  return playlistId;
}
