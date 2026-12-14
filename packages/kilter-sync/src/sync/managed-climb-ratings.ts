import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbRatings as ratings } from '@boardsesh/db/schema';
import { buildClimbOpinionValues, climbOpinionConflict } from '@boardsesh/db/queries';

export const ratingKey = { boardType: ratings.boardType, climbUuid: ratings.climbUuid, angle: ratings.angle };

/** Link metadata follows the snapshot even when the provider's choice is
 * older than a local decision. A missing date can only update the link. */
export async function mergeKilterRatings(
  tx: Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'insert'>,
  rows: Array<typeof ratings.$inferInsert>,
) {
  const values = rows.map(({ rating, ...row }) => ({
    ...row,
    ...buildClimbOpinionValues({
      userId: row.userId,
      boardType: row.boardType,
      climbUuid: row.climbUuid,
      angle: row.angle,
      rating: rating ?? undefined,
      difficulty: row.difficultyGradeId ?? undefined,
      origin: 'kilter_pull',
      decidedAt: row.createdAt ?? undefined,
    }),
  }));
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
