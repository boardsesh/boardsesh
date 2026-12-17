import { sql } from 'drizzle-orm';
import { BOULDER_GRADES } from '@boardsesh/board-constants/boulder-grade-mapping';
import { boardClimbRatings as opinions } from '../../schema/boards/unified';

export const difficultyIds = new Set<number>(BOULDER_GRADES.map((grade) => grade.difficulty_id));
export const validDifficulties = sql.join(
  [...difficultyIds].map((id) => sql`${id}`),
  sql`, `,
);

// The original MoonBoard import (#8717) stored rated attempts separately
// from the tick and marked the calendar day at exactly noon UTC. Compare at
// midnight, as for live logbook imports. Exclude unverified creation dates.
export const hasLegacyMoonRating = sql`(
  ${opinions.boardType} = 'moonboard' AND ${opinions.ratingUpdatedAt} IS NULL
  AND ${opinions.kilterId} IS NULL AND ${opinions.auroraId} IS NULL
  AND ${opinions.rating} BETWEEN 1 AND 5 AND ${opinions.createdAt}::time = time '12:00'
  AND date_trunc('day', ${opinions.createdAt}) <= (now() AT TIME ZONE 'UTC')
)`;

// Kilter wrote standalone opinions before the two decision clocks.
// An upstream created_at went through a JS Date, with millisecond precision.
// An absent/invalid date defaulted BOTH timestamps to transaction now().
// Also reject sub-millisecond defaults whose updated_at has since changed.
export const hasLegacySourceTime = sql`(
  NOT ${opinions.kilterSourceChecked} AND ${opinions.kilterId} IS NOT NULL AND ${opinions.kilterDetachedAt} IS NULL
  AND ${opinions.createdAt} <= (now() AT TIME ZONE 'UTC')
  AND ${opinions.createdAt} < ${opinions.updatedAt}
  AND ${opinions.createdAt} = date_trunc('milliseconds', ${opinions.createdAt})
)`;
