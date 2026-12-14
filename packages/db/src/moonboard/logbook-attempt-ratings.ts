import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { climbOpinionWritesEnabled } from '../queries/climb-opinion-rollout.js';
import { buildClimbOpinionValues, climbOpinionConflict } from '../queries/climb-opinions/index.js';
import { boardClimbRatings } from '../schema/boards/unified.js';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** Rows per insert, well below the driver's bound-parameter limit. */
export const RATINGS_PER_INSERT = 1000;

/** A rated attempt that joined a canonical climb in this run. */
export type AttemptRating = {
  entryId: string;
  canonical: string;
  angle: number;
  /** Neutral-noon calendar date, `YYYY-MM-DD 12:00:00`. */
  climbedAt: string;
  rating: number;
};

/**
 * Opinion writers compare each entry's verified calendar day against the
 * current stars or withdrawal. In legacy mode the following rules apply.
 *
 * Keep the stars of rated attempts as the climber's rating of that climb and
 * angle in `board_climb_ratings`, since a Boardsesh attempt tick carries none.
 * The ascents feeds already read this table as the tick's `effectiveQuality`
 * when the tick has no stars of its own; ratings are 1-5 there as on ticks.
 *
 * One row per (climb, angle): of this run's entries the newest date wins, ties
 * to the higher source id. An existing rating is never overwritten unless it is
 * one this import wrote for an older entry: `created_at` holds the entry's
 * date, so the newest climbed date wins across runs as well, and a replay with
 * the same date changes nothing. A later run's entry from the same day as the
 * stored one therefore leaves it alone, whatever its source id. Until this table records who wrote a row, a
 * MoonBoard row without Kilter or Aurora ids is this import's; it is the only
 * MoonBoard writer today.
 *
 * Returns how many entries' stars were written, and how many were left out
 * because the climber already had a rating there or a newer entry won.
 */
export async function keepAttemptRatings(
  db: DrizzleDb,
  userId: string,
  ratings: readonly AttemptRating[],
): Promise<{ written: number; alreadyRated: number }> {
  const newest = new Map<string, AttemptRating>();
  for (const rating of ratings) {
    const key = JSON.stringify([rating.canonical, rating.angle]);
    const current = newest.get(key);
    const newer =
      !current ||
      rating.climbedAt > current.climbedAt ||
      (rating.climbedAt === current.climbedAt && Number(rating.entryId) > Number(current.entryId));
    if (newer) {
      newest.set(key, rating);
    }
  }
  if (!newest.size) {
    return { written: 0, alreadyRated: 0 };
  }
  const now = new Date();
  const unique = [...newest.values()];
  let written = 0;
  // Seven parameters a row; postgres rejects a query with 65,534 or more, and
  // a snapshot may carry 10,000 entries. Every chunk runs in the caller's transaction.
  for (let start = 0; start < unique.length; start += RATINGS_PER_INSERT) {
    const chunk = unique.slice(start, start + RATINGS_PER_INSERT);
    if (climbOpinionWritesEnabled()) {
      const votes = chunk
        .map(({ canonical, angle, rating, climbedAt }) =>
          buildClimbOpinionValues({
            userId,
            boardType: 'moonboard',
            climbUuid: canonical,
            angle,
            rating,
            origin: 'moonboard_import',
            decidedAt: new Date(climbedAt.slice(0, 10)),
          }),
        )
        .filter((vote) => vote.ratingUpdatedAt);
      if (votes.length) {
        const accepted = await db
          .insert(boardClimbRatings)
          .values(votes)
          .onConflictDoUpdate(climbOpinionConflict())
          .returning({ id: boardClimbRatings.id });
        written += accepted.length;
      }
      continue;
    }
    const writtenRows = await db
      .insert(boardClimbRatings)
      .values(
        chunk.map((rating) => ({
          boardType: 'moonboard',
          climbUuid: rating.canonical,
          angle: rating.angle,
          userId,
          rating: rating.rating,
          // The table stores Date-mode timestamps. created_at keeps when the
          // climber rated: the entry's own calendar date at neutral noon.
          createdAt: new Date(`${rating.climbedAt.slice(0, 10)}T12:00:00Z`),
          updatedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [
          boardClimbRatings.boardType,
          boardClimbRatings.climbUuid,
          boardClimbRatings.angle,
          boardClimbRatings.userId,
        ],
        set: { rating: sql`excluded.rating`, createdAt: sql`excluded.created_at`, updatedAt: sql`excluded.updated_at` },
        setWhere: and(
          eq(boardClimbRatings.boardType, 'moonboard'),
          isNull(boardClimbRatings.ratingUpdatedAt),
          isNull(boardClimbRatings.kilterId),
          isNull(boardClimbRatings.auroraId),
          lt(boardClimbRatings.createdAt, sql`excluded.created_at`),
        ),
      })
      .returning({ id: boardClimbRatings.id });
    written += writtenRows.length;
  }
  return { written, alreadyRated: ratings.length - written };
}
