import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbRatings as ratings } from '@boardsesh/db/schema';
import { buildClimbOpinionValues, climbOpinionConflict } from '@boardsesh/db/queries';

export const ratingKey = { boardType: ratings.boardType, climbUuid: ratings.climbUuid, angle: ratings.angle };

type Rating = typeof ratings.$inferInsert;
type Writer = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'insert'>;

/** The most recent record owns the provider link. A different record may
 * carry the latest stars or grade. The bucket is sorted newest first. */
export function foldKilterDecisions(bucket: { values: Rating; clearStars: boolean }[]) {
  const winner = bucket[0]!.values;
  let fields: Partial<Rating> = {};
  for (const { values: row, clearStars } of [...bucket].reverse()) {
    fields = {
      ...fields,
      ...buildClimbOpinionValues({
        userId: row.userId,
        boardType: row.boardType,
        climbUuid: row.climbUuid,
        angle: row.angle,
        rating: clearStars ? null : (row.rating ?? undefined),
        difficulty: row.difficultyGradeId ?? undefined,
        origin: 'kilter_pull',
        decidedAt: row.createdAt ?? undefined,
      }),
    };
  }
  // Neither an undated value nor an out-of-scale raw grade is evidence.
  return { ...winner, rating: null, ...fields };
}

/** Even a losing link can supply a more recent decision for one field.
 * On conflict update only the opinion columns. Never move the surrogate. */
export async function mergeUnlinkedDecisions(tx: Writer, rows: Rating[]) {
  const changed = [];
  for (let offset = 0; offset < rows.length; offset += 250) {
    const patches = rows
      .slice(offset, offset + 250)
      .filter((row) => row.ratingUpdatedAt || row.difficultyUpdatedAt)
      .map(
        ({
          userId,
          climbUuid,
          boardType,
          angle,
          rating,
          ratingOrigin,
          ratingUpdatedAt,
          difficulty,
          difficultyOrigin,
          difficultyUpdatedAt,
        }) => ({
          userId,
          climbUuid,
          boardType,
          angle,
          rating,
          ratingOrigin,
          ratingUpdatedAt,
          difficulty,
          difficultyOrigin,
          difficultyUpdatedAt,
        }),
      );
    if (patches.length) {
      changed.push(
        ...(await tx.insert(ratings).values(patches).onConflictDoUpdate(climbOpinionConflict()).returning(ratingKey)),
      );
    }
  }
  return changed;
}

/** Provider links survive even when a native choice wins the clock comparison. */
export async function mergeKilterRatings(tx: Writer, values: Rating[]) {
  const merge = climbOpinionConflict();
  return tx
    .insert(ratings)
    .values(values)
    .onConflictDoUpdate({
      ...merge,
      set: {
        ...merge.set,
        kilterId: sql`EXCLUDED.kilter_id`,
        difficultyGradeId: sql`EXCLUDED.difficulty_grade_id`,
        comment: sql`COALESCE(EXCLUDED.comment, ${ratings.comment})`,
        kilterDetachedAt: null,
      },
      setWhere: sql`${merge.setWhere} OR ${ratings.kilterDetachedAt} IS NOT NULL OR
     (${ratings.kilterId}, ${ratings.difficultyGradeId}, ${ratings.comment}) IS DISTINCT FROM
     (EXCLUDED.kilter_id, EXCLUDED.difficulty_grade_id, COALESCE(EXCLUDED.comment, ${ratings.comment}))`,
    })
    .returning(ratingKey);
}
