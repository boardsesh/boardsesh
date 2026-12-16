import { formatGradeBand, formatGradeByDifficultyId, type GradeDisplayFormat } from './grade-display';

/**
 * How benchmark completion names a list's grades, in one place so the Profile
 * card, the detail screen and the recap pages cannot disagree. Give it every
 * difficulty id on one setup's list; it returns the label of each. Ids that get
 * the same label are one row (`mergeBenchmarkGradeRows`).
 *
 * Grades read the way every other screen reads them, "+" split included:
 *
 * - `'v-grade'`: the app's V label. 6c is `"V5"` and 6c+ is `"V5+"`; 4a, 4b
 *   and 4c are all `"V0"`, so they are one row.
 * - `'font'`: the Font grade. 6C and 6C+ are different grades there.
 * - `'both'`: the V label and the Font grades it covers on this list,
 *   `"V5 / 6C"`, `"V5+ / 6C+"`, `"V0 / 4A – 4C"`.
 *
 * A row only exists for a grade the list has benchmarks at, so a board with no
 * 6c+ benchmark shows no V5+ row.
 *
 * `boardName` picks the board's own conversion: MoonBoard's 6A is V2, so its
 * 6A+ is the only V3 and reads `"V3"`, never `"V3+"`. An id the board's scale
 * does not know reads as the id.
 */
export function benchmarkGradeLabeller(
  difficultyIds: readonly number[],
  format: GradeDisplayFormat,
  boardName: string,
): (difficultyId: number) => string {
  if (format !== 'both') {
    return (difficultyId) => formatGradeByDifficultyId(difficultyId, format, boardName) ?? String(difficultyId);
  }
  // 'both': the Font span of a V grade depends on which of its ids are on the list.
  const idsByVGrade = new Map<string, number[]>();
  for (const difficultyId of new Set(difficultyIds)) {
    const vGrade = formatGradeByDifficultyId(difficultyId, 'v-grade', boardName);
    if (vGrade) {
      idsByVGrade.set(vGrade, [...(idsByVGrade.get(vGrade) ?? []), difficultyId]);
    }
  }
  const labels = new Map<number, string>();
  for (const [vGrade, ids] of idsByVGrade) {
    const fontSpan = formatGradeBand(Math.min(...ids), Math.max(...ids), 'font', boardName);
    const label = fontSpan ? `${vGrade} / ${fontSpan}` : vGrade;
    for (const difficultyId of ids) {
      labels.set(difficultyId, label);
    }
  }
  return (difficultyId) =>
    labels.get(difficultyId) ?? formatGradeByDifficultyId(difficultyId, 'both', boardName) ?? String(difficultyId);
}
