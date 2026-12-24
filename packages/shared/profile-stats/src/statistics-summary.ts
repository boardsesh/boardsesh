import { formatGradeByDifficultyId, type GradeDisplayFormat } from '@boardsesh/play-view';
import { getDifficultyMapping } from './grade-mapping';
import { getLayoutDisplayName } from './layouts';
import type { ProfileStatsData, RawStatisticsSummary, RawLayoutPercentage } from './types';

/**
 * Lifetime per-layout shares from the `userProfileStats` aggregate. That
 * response carries no wall names — the aggregate groups by layout id — so the
 * caller passes the names its tick data knows (from buildLayoutNameLookup)
 * to keep a spray wall's row reading `Spray wall · <name>` instead of its raw
 * layout id. Without a name for a layout the label falls back to the
 * catalogue resolution exactly as before.
 */
export function buildStatisticsSummary(
  profileStats: ProfileStatsData | null,
  gradeFormat: GradeDisplayFormat = 'v-grade',
  layoutNames?: ReadonlyMap<string, string>,
): RawStatisticsSummary {
  if (!profileStats) {
    return { totalAscents: 0, layoutPercentages: [] };
  }

  const totalAscents = profileStats.totalDistinctClimbs;

  const layoutsWithExactPercentages = profileStats.layoutStats
    .map((stats) => {
      const exactPercentage = totalAscents > 0 ? (stats.distinctClimbCount / totalAscents) * 100 : 0;
      const mapping = getDifficultyMapping(gradeFormat, stats.boardType);
      const grades: Record<string, number> = {};
      let hardestDifficulty: number | null = null;
      stats.gradeCounts.forEach(({ grade, count }) => {
        const difficultyNum = Number(grade);
        if (grade.trim() !== '' && Number.isInteger(difficultyNum) && count > 0) {
          const gradeName = mapping[difficultyNum];
          if (gradeName) {
            grades[gradeName] = (grades[gradeName] || 0) + count;
            if (hardestDifficulty == null || difficultyNum > hardestDifficulty) {
              hardestDifficulty = difficultyNum;
            }
          }
        }
      });
      return {
        layoutKey: stats.layoutKey,
        boardType: stats.boardType,
        layoutId: stats.layoutId,
        displayName: getLayoutDisplayName(stats.boardType, stats.layoutId, layoutNames?.get(stats.layoutKey)),
        count: stats.distinctClimbCount,
        grades,
        hardestSend:
          hardestDifficulty == null
            ? null
            : {
                difficulty: hardestDifficulty,
                label:
                  formatGradeByDifficultyId(hardestDifficulty, gradeFormat, stats.boardType) ??
                  mapping[hardestDifficulty],
                status: 'send' as const,
              },
        exactPercentage,
        percentage: Math.floor(exactPercentage),
        remainder: exactPercentage - Math.floor(exactPercentage),
      };
    })
    .filter((layout) => layout.count > 0)
    .sort((a, b) => b.count - a.count || a.layoutKey.localeCompare(b.layoutKey));

  // Distribute remaining percentage points using largest remainder method
  const totalFloored = layoutsWithExactPercentages.reduce((sum, l) => sum + l.percentage, 0);
  const remaining = 100 - totalFloored;
  const sortedByRemainder = [...layoutsWithExactPercentages].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < remaining && i < sortedByRemainder.length; i++) {
    sortedByRemainder[i].percentage += 1;
  }

  const layoutPercentages: RawLayoutPercentage[] = layoutsWithExactPercentages.map(
    ({ exactPercentage: _exactPercentage, remainder: _remainder, ...rest }) => rest,
  );

  return { totalAscents, layoutPercentages };
}
