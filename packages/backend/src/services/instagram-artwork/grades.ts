import { formatGradeByDifficultyId, type GradeDisplayFormat } from '@boardsesh/play-view';
import type { GradeBar } from './model';

type SendGroup = { boardType: string; difficulty: number | null; sends: number };

/** Group by the displayed grade. Two boards can give the same difficulty a different V grade. */
export function gradeBars(groups: readonly SendGroup[], format: GradeDisplayFormat): GradeBar[] {
  const bars = new Map<string, GradeBar>();
  for (const { boardType, difficulty, sends } of groups) {
    if (sends === 0 || difficulty === null) {
      continue;
    }
    const grade = formatGradeByDifficultyId(difficulty, format, boardType);
    if (!grade) {
      continue;
    }
    const existing = bars.get(grade);
    bars.set(grade, {
      grade,
      count: (existing?.count ?? 0) + sends,
      difficulty: Math.max(existing?.difficulty ?? difficulty, difficulty),
    });
  }
  // At equal difficulty the higher V grade wins (6A is V2 on MoonBoard and V3 on Kilter).
  return [...bars.values()].sort(
    (left, right) =>
      Number(left.difficulty) - Number(right.difficulty) ||
      left.grade.localeCompare(right.grade, 'en', { numeric: true }),
  );
}
