/** A pyramid row reduced to what the card reads: one grade label's sends, across boards. */
export type GradeBar = { label: string; difficulty: number; sends: number; flashes: number };

/** The second grade counts as "where the volume sits" from this share of the first one's sends. */
export const SECOND_GRADE_MIN_SHARE = 0.5;

export type ModalGrades = {
  /** One or two rows, easier grade first ("V4 and V5"). */
  rows: GradeBar[];
  /** The hardest row in scope (the pyramid's top, the first row). */
  hardest: GradeBar;
};

/**
 * Where a climber's volume sits: the grade with the most sends and, when a second grade holds at
 * least half as many, that one too. `rows` come hardest first (as `mergeGradeRows` keeps them), and
 * that order, not the difficulty id, decides "harder": MoonBoard reads one id a grade below the
 * other boards, so ids from two boards do not compare. Ties on count go to the harder grade. Null
 * when there is no graded send (an ungraded-only scope has no pyramid rows).
 */
export function modalGrades(rows: readonly GradeBar[]): ModalGrades | null {
  if (rows.length === 0) {
    return null;
  }
  const ranked = rows
    .map((row, position) => ({ row, position }))
    .sort((left, right) => right.row.sends - left.row.sends || left.position - right.position);
  const [first, second] = ranked;
  const picked = second && second.row.sends >= first.row.sends * SECOND_GRADE_MIN_SHARE ? [first, second] : [first];
  return {
    rows: picked.sort((left, right) => right.position - left.position).map(({ row }) => row),
    hardest: rows[0],
  };
}

/**
 * One bar per grade label. With every board chosen a grade has one row per board; rows that read
 * alike in the climber's format (V4 on Kilter, V4 on Tension) sum into one bar. The merged bar keeps
 * the position and the hardest difficulty of its rows, so hardest-first order survives.
 */
export function mergeGradeRows(
  rows: readonly { difficulty: number; boardType: string; sends: number; flashes: number }[],
  labelOf: (row: { difficulty: number; boardType: string }) => string,
): GradeBar[] {
  const bars = new Map<string, GradeBar>();
  for (const row of rows) {
    const label = labelOf(row);
    const bar = bars.get(label);
    if (bar) {
      bar.sends += row.sends;
      bar.flashes += row.flashes;
      bar.difficulty = Math.max(bar.difficulty, row.difficulty);
    } else {
      bars.set(label, { label, difficulty: row.difficulty, sends: row.sends, flashes: row.flashes });
    }
  }
  return [...bars.values()];
}
