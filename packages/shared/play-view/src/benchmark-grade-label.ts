import { formatGradeBand, formatGradeByDifficultyId, type GradeDisplayFormat } from './grade-display';

/** The V label without the app's "+" split: 6b and 6b+ are both "V4" on a benchmark list. */
function baseVGrade(difficultyId: number, boardName: string): string | null {
  const label = formatGradeByDifficultyId(difficultyId, 'v-grade', boardName);
  return label ? label.replace(/\+$/, '') : null;
}

/**
 * How benchmark completion names a list's grades, in one place so the Profile
 * card, the detail screen and the recap pages cannot disagree. Give it every
 * difficulty id on one setup's list; it returns the label of each. Ids that get
 * the same label are one row (`mergeBenchmarkGradeRows`).
 *
 * A climber chasing "every V4 benchmark" means the catalogue's V4, which holds
 * 6b and 6b+. Other screens split those as V4 and V4+; a benchmark list does
 * not:
 *
 * - `'v-grade'`: the base V grade, no "+". 6b and 6b+ are both `"V4"`.
 * - `'font'`: unchanged. 6B and 6B+ are different grades there.
 * - `'both'`: the base V grade and the Font grades it covers on this list,
 *   `"V4 / 6B – 6B+"`, or `"V4 / 6B"` when the list has only one of them.
 *
 * `boardName` picks the board's own conversion: MoonBoard's 6A is V2, so its
 * 6A+ is the only V3. An id the board's scale does not know reads as the id.
 */
export function benchmarkGradeLabeller(
  difficultyIds: readonly number[],
  format: GradeDisplayFormat,
  boardName: string,
): (difficultyId: number) => string {
  if (format === 'font') {
    return (difficultyId) => formatGradeByDifficultyId(difficultyId, 'font', boardName) ?? String(difficultyId);
  }
  if (format === 'v-grade') {
    return (difficultyId) => baseVGrade(difficultyId, boardName) ?? String(difficultyId);
  }
  // 'both': the Font span of a V grade depends on which of its ids are on the list.
  const idsByVGrade = new Map<string, number[]>();
  for (const difficultyId of new Set(difficultyIds)) {
    const vGrade = baseVGrade(difficultyId, boardName);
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
  return (difficultyId) => labels.get(difficultyId) ?? baseVGrade(difficultyId, boardName) ?? String(difficultyId);
}
