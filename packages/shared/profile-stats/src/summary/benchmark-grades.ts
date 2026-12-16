/**
 * One grade of one setup's benchmark list: how many of its benchmarks the
 * climber has sent (`done`) out of how many there are (`total`). `difficulty`
 * is the list's own grade as a difficulty id; label it on the setup's board
 * (`formatGradeByDifficultyId`), because MoonBoard reads its ids its own way.
 */
export type BenchmarkGradeRow = {
  difficulty: number;
  done: number;
  total: number;
  /**
   * The local date (`YYYY-MM-DD`) the climber first held every benchmark of the
   * grade: the latest first send among them. Null while one is still to do. It
   * is measured against today's list, so a benchmark added later that the
   * climber had already sent leaves the date where it was.
   */
  completedOn: string | null;
};

/** A row's share as a fraction that compares exactly: `done / total`. */
type Progress = Pick<BenchmarkGradeRow, 'difficulty' | 'done' | 'total'>;

/**
 * The grade closest to complete: among grades with at least one benchmark sent
 * and at least one still to do, the highest share done. Ties go to the grade
 * with fewer left, then to the easier grade (the lower id). Grades not started
 * never count, so a single V12 benchmark nobody has tried is never "1 to go".
 * Null when every started grade is complete.
 *
 * Generic over the row so a client that merges rows by label (4a, 4b and 4c are
 * all V0) picks from the merged rows with the same rule.
 */
export function closestBenchmarkGrade<Row extends Progress>(rows: readonly Row[]): Row | null {
  let best: Row | null = null;
  for (const row of rows) {
    if (row.done <= 0 || row.done >= row.total) {
      continue;
    }
    if (!best) {
      best = row;
      continue;
    }
    // Cross-multiplied so 2/3 and 4/6 tie exactly.
    const shareOrder = row.done * best.total - best.done * row.total;
    const leftOrder = best.total - best.done - (row.total - row.done);
    if (
      shareOrder > 0 ||
      (shareOrder === 0 && (leftOrder > 0 || (leftOrder === 0 && row.difficulty < best.difficulty)))
    ) {
      best = row;
    }
  }
  return best;
}

/**
 * A row merged with the others that read the same in the climber's grade format. `difficulty` is
 * the lowest id under the label and `maxDifficulty` the highest, so "V0" (4a to 4c) is ids 10..12:
 * the grade range a search for the row's climbs asks for.
 */
export type LabelledBenchmarkGradeRow = BenchmarkGradeRow & { label: string; maxDifficulty: number };

/** The later of two YYYY-MM-DD dates, or null while either grade is unfinished. */
function laterDate(left: string | null, right: string | null): string | null {
  if (left === null || right === null) {
    return null;
  }
  return left > right ? left : right;
}

/**
 * One row per grade label, easiest first. The server counts per difficulty id;
 * in the V format several ids are one grade (4a, 4b and 4c are all V0; 5a and
 * 5b are both V1), and the climber means "every V0 benchmark", so their rows
 * sum. `labelOf` decides what reads alike: benchmark completion passes
 * `benchmarkGradeLabeller` (`@boardsesh/play-view`), which keeps the "+" split
 * (6c is V5, 6c+ is V5+) and keeps Font ids apart. The merged row keeps
 * the lowest id, and it is complete only when every row in it is, on the latest
 * of their dates. Rows must all be on one board, as one setup's rows are.
 */
export function mergeBenchmarkGradeRows(
  rows: readonly BenchmarkGradeRow[],
  labelOf: (difficulty: number) => string,
): LabelledBenchmarkGradeRow[] {
  const merged = new Map<string, LabelledBenchmarkGradeRow>();
  const ascending = [...rows].sort((left, right) => left.difficulty - right.difficulty);
  for (const row of ascending) {
    const label = labelOf(row.difficulty);
    const existing = merged.get(label);
    if (!existing) {
      merged.set(label, { ...row, label, maxDifficulty: row.difficulty });
      continue;
    }
    existing.maxDifficulty = row.difficulty;
    existing.done += row.done;
    existing.total += row.total;
    existing.completedOn = laterDate(existing.completedOn, row.completedOn);
  }
  return [...merged.values()];
}

/** Benchmarks sent out of benchmarks on the list, over every grade of a setup. */
export function benchmarkTotals(rows: readonly Pick<BenchmarkGradeRow, 'done' | 'total'>[]): {
  done: number;
  total: number;
} {
  let done = 0;
  let total = 0;
  for (const row of rows) {
    done += row.done;
    total += row.total;
  }
  return { done, total };
}

/**
 * The row a short list of grades centres on. The closest grade when there is
 * one; otherwise the next grade still to do above the hardest grade with a
 * send (where the climber is heading), else that hardest grade itself (every
 * grade up to it complete). -1 for no rows. Rows run easiest first.
 */
export function benchmarkFocusIndex<Row extends Progress>(rows: readonly Row[], closest: Row | null): number {
  const closestIndex = closest ? rows.indexOf(closest) : -1;
  if (closestIndex >= 0) {
    return closestIndex;
  }
  let hardestSent = -1;
  rows.forEach((row, index) => {
    if (row.done > 0) {
      hardestSent = index;
    }
  });
  const nextToDo = rows.findIndex((row, index) => index > hardestSent && row.done < row.total);
  if (nextToDo >= 0) {
    return nextToDo;
  }
  return hardestSent >= 0 ? hardestSent : Math.min(0, rows.length - 1);
}

/**
 * Up to `size` neighbouring rows around `focusIndex`, the focus in the middle
 * where the ends allow: the Profile card's short list of grades.
 */
export function benchmarkGradeWindow<Row>(rows: readonly Row[], focusIndex: number, size: number): Row[] {
  if (rows.length <= size) {
    return [...rows];
  }
  const start = Math.min(Math.max(focusIndex - Math.floor((size - 1) / 2), 0), rows.length - size);
  return rows.slice(start, start + size);
}
