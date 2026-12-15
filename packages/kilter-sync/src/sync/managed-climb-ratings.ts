import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbRatings as ratings } from '@boardsesh/db/schema';
import { buildClimbOpinionValues, climbOpinionConflict, climbOpinionWritesEnabled } from '@boardsesh/db/queries';

const ratingKey = { boardType: ratings.boardType, climbUuid: ratings.climbUuid, angle: ratings.angle };

type Rating = typeof ratings.$inferInsert;
type Writer = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'insert' | 'update'>;

/** The most recent record owns the provider link. A different record may
 * carry the latest stars or grade. The bucket is sorted newest first. */
export function foldKilterDecisions(bucket: { values: Rating; clearStars: boolean }[]) {
  const winner = bucket[0]!.values;
  let fields: Partial<Rating> = {};
  for (const { values: row, clearStars } of [...bucket].reverse()) {
    const decision = buildClimbOpinionValues({
      userId: row.userId,
      boardType: row.boardType,
      climbUuid: row.climbUuid,
      angle: row.angle,
      rating: clearStars ? null : (row.rating ?? undefined),
      difficulty: row.difficultyGradeId ?? undefined,
      origin: 'kilter_pull',
      decidedAt: row.createdAt,
    });
    if (decision.ratingUpdatedAt) {
      decision.ratingKilterId = row.kilterId;
    }
    if (decision.difficultyUpdatedAt) {
      decision.difficultyKilterId = row.kilterId;
    }
    fields = { ...fields, ...decision };
  }
  // Neither an undated value nor an out-of-scale raw grade is evidence.
  return { ...winner, kilterSourceChecked: true, kilterCreatedAt: winner.createdAt, rating: null, ...fields };
}

/** REMOVE and upstream moves revoke only this supplier's fields. Keep
 * the original supplier and clock for exact replay, including a clear.
 * When the linked row goes away, promote the newest surviving supplier.
 * Only a row with no live link needs the row-wide detach marker. */
export async function detachKilterRatings(tx: Writer, userId: string, ids: string[]) {
  const unlink = inArray(ratings.kilterId, ids);
  if (!climbOpinionWritesEnabled()) {
    // Legacy sync detaches the entire row. Preserve local-only weight and
    // exclude the row from push-back and historical star fallbacks.
    const detachedAt = new Date();
    await tx
      .update(ratings)
      .set({ kilterId: null, kilterDetachedAt: detachedAt, updatedAt: detachedAt })
      .where(and(eq(ratings.userId, userId), unlink));
    return [];
  }
  const stars = and(eq(ratings.ratingOrigin, 'kilter_pull'), inArray(ratings.ratingKilterId, ids));
  const grade = and(eq(ratings.difficultyOrigin, 'kilter_pull'), inArray(ratings.difficultyKilterId, ids));
  const keepStars = sql`${ratings.ratingOrigin} = 'kilter_pull' AND NOT (${stars})`;
  const keepGrade = sql`${ratings.difficultyOrigin} = 'kilter_pull' AND NOT (${grade})`;
  const preferStars = sql`${keepStars} AND (
    (${keepGrade}) IS NOT TRUE OR ${ratings.ratingUpdatedAt} > ${ratings.difficultyUpdatedAt}
    OR (${ratings.ratingUpdatedAt} = ${ratings.difficultyUpdatedAt} AND ${ratings.ratingKilterId} < ${ratings.difficultyKilterId})
  )`;
  const now = sql`clock_timestamp() AT TIME ZONE 'UTC'`;
  return tx
    .update(ratings)
    .set({
      rating: sql`CASE WHEN ${stars} THEN NULL ELSE ${ratings.rating} END`,
      ratingOrigin: sql`CASE WHEN ${stars} THEN NULL ELSE ${ratings.ratingOrigin} END`,
      difficulty: sql`CASE WHEN ${grade} THEN NULL ELSE ${ratings.difficulty} END`,
      difficultyOrigin: sql`CASE WHEN ${grade} THEN NULL ELSE ${ratings.difficultyOrigin} END`,
      kilterId: sql`CASE WHEN ${unlink} THEN
      CASE WHEN ${preferStars} THEN ${ratings.ratingKilterId} WHEN ${keepGrade} THEN ${ratings.difficultyKilterId} END
      ELSE ${ratings.kilterId} END`,
      kilterCreatedAt: sql`CASE WHEN ${unlink} THEN
      CASE WHEN ${preferStars} THEN ${ratings.ratingUpdatedAt} WHEN ${keepGrade} THEN ${ratings.difficultyUpdatedAt} END
      ELSE ${ratings.kilterCreatedAt} END`,
      kilterDetachedAt: sql`CASE WHEN ${unlink} AND (${keepStars} OR ${keepGrade}) IS NOT TRUE
      THEN ${now} ELSE ${ratings.kilterDetachedAt} END`,
      updatedAt: now,
    })
    .where(and(eq(ratings.userId, userId), or(unlink, stars, grade)))
    .returning(ratingKey);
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
          ratingKilterId,
          ratingUpdatedAt,
          difficulty,
          difficultyOrigin,
          difficultyKilterId,
          difficultyUpdatedAt,
        }) => ({
          userId,
          climbUuid,
          boardType,
          angle,
          rating,
          ratingOrigin,
          ratingKilterId,
          ratingUpdatedAt,
          difficulty,
          difficultyOrigin,
          difficultyKilterId,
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
        kilterCreatedAt: sql`EXCLUDED.kilter_created_at`,
        kilterSourceChecked: true,
        difficultyGradeId: sql`EXCLUDED.difficulty_grade_id`,
        comment: sql`COALESCE(EXCLUDED.comment, ${ratings.comment})`,
        kilterDetachedAt: null,
      },
      setWhere: sql`${merge.setWhere} OR NOT ${ratings.kilterSourceChecked} OR ${ratings.kilterDetachedAt} IS NOT NULL OR
     (${ratings.kilterId}, ${ratings.kilterCreatedAt}, ${ratings.difficultyGradeId}, ${ratings.comment}) IS DISTINCT FROM
     (EXCLUDED.kilter_id, EXCLUDED.kilter_created_at, EXCLUDED.difficulty_grade_id, COALESCE(EXCLUDED.comment, ${ratings.comment}))`,
    })
    .returning(ratingKey);
}
