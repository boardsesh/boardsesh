import { getGradeLabel } from '@boardsesh/db/queries';
import { resolveClimbDisplayName } from '@/app/lib/string-utils';
import type { OgClimbCardIdentity } from '@/app/components/board-renderer/util';
import type { BoardName } from '@/app/lib/types';

/**
 * A share uses the grade on the climb row for the requested angle. Search
 * structured data can instead supply stats for its representative angle.
 */
export function buildOgClimbCardIdentity(
  climb: { name?: string | null; difficulty?: string | null; setter_username?: string | null },
  boardName: BoardName,
  angle: number,
  angleStats: readonly { angle: number; display_difficulty: number | null }[] = [],
): OgClimbCardIdentity {
  const matchingStats = angleStats.find((stats) => stats.angle === angle);
  const matchingGrade =
    matchingStats?.display_difficulty === null || matchingStats?.display_difficulty === undefined
      ? undefined
      : getGradeLabel(Math.round(matchingStats.display_difficulty));

  return {
    name: resolveClimbDisplayName(climb.name, boardName),
    grade: matchingGrade ?? climb.difficulty,
    setter: climb.setter_username,
    angle,
  };
}
