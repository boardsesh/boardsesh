import { sql } from 'drizzle-orm';
import { BOULDER_GRADES } from '@boardsesh/board-constants/boulder-grade-mapping';
import { boardClimbRatings as opinions } from '../../schema/boards/unified';

export const difficultyIds = new Set<number>(BOULDER_GRADES.map((grade) => grade.difficulty_id));
export const validDifficulties = sql.join(
  [...difficultyIds].map((id) => sql`${id}`),
  sql`, `,
);

// Before the two decision clocks, only Kilter wrote standalone opinions.
// An upstream created_at went through a JS Date, with millisecond precision.
// An absent/invalid date defaulted BOTH timestamps to transaction now().
// Also reject sub-millisecond defaults whose updated_at has since changed.
export const hasLegacySourceTime = sql`(
  NOT ${opinions.kilterSourceChecked} AND ${opinions.kilterId} IS NOT NULL AND ${opinions.kilterDetachedAt} IS NULL
  AND ${opinions.createdAt} <= (now() AT TIME ZONE 'UTC')
  AND ${opinions.createdAt} < ${opinions.updatedAt}
  AND ${opinions.createdAt} = date_trunc('milliseconds', ${opinions.createdAt})
)`;
