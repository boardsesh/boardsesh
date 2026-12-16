import { boardLayoutName, getBoardCapabilities, setupAngleLabel } from '@boardsesh/board-config';
import type { ProfileBenchmarksData } from '@boardsesh/graphql/operations';
import { benchmarkGradeLabeller, type GradeDisplayFormat } from '@boardsesh/play-view';
import {
  benchmarkFocusIndex,
  benchmarkGradeWindow,
  benchmarkTotals,
  closestBenchmarkGrade,
  mergeBenchmarkGradeRows,
  type LabelledBenchmarkGradeRow,
} from '@boardsesh/profile-stats';
import type { BenchmarkSetupRequest } from './use-profile-benchmarks';

/** The board's word for its list. A label only, never a maker's endorsement. */
export type BenchmarkTerm = 'verified' | 'benchmark';

/** How many grades the Profile card lists: the focus grade and its neighbours. */
export const BENCHMARK_CARD_ROWS = 5;

/** One grade row as drawn: the label in the climber's grade format, its counts, whether it is done. */
export type BenchmarkGradeItem = {
  /** The lowest difficulty id under the label: stable across a refetch, so a list key. */
  difficulty: number;
  /** The highest difficulty id under the label: "V0" is 10 (4a) to 12 (4c). */
  maxDifficulty: number;
  label: string;
  done: number;
  total: number;
  complete: boolean;
};

/** What the headline says: the grade closest to complete, else the hardest grade the climber has finished. */
export type BenchmarkHeadline =
  | { kind: 'progress'; grade: string; done: number; total: number }
  | { kind: 'complete'; grade: string };

export type BenchmarkModel = {
  term: BenchmarkTerm;
  setup: BenchmarkSetupRequest;
  /** The climber's wall the list was fitted to (size and hold sets), when the server named one. */
  wall: BenchmarkWall | null;
  /** Every grade of the setup, easiest first, ids that read alike merged. */
  rows: BenchmarkGradeItem[];
  /** The Profile card's short list around the focus grade. */
  cardRows: BenchmarkGradeItem[];
  headline: BenchmarkHeadline;
  overall: { done: number; total: number };
};

/** A wall's size and hold sets, as the server sends them for a setup. */
export type BenchmarkWall = { sizeId: number; setIds: number[] };

const toItem = (row: LabelledBenchmarkGradeRow): BenchmarkGradeItem => ({
  difficulty: row.difficulty,
  maxDifficulty: row.maxDifficulty,
  label: row.label,
  done: row.done,
  total: row.total,
  complete: row.done >= row.total,
});

export function benchmarkTermOf(term: string): BenchmarkTerm {
  return term === 'verified' ? 'verified' : 'benchmark';
}

/** The term a board uses, for a title drawn before its answer arrives. Null (every board) reads "Benchmarks". */
export function benchmarkTermOfBoard(boardType: string | null): BenchmarkTerm {
  return boardType ? benchmarkTermOf(getBoardCapabilities(boardType).benchmarkTerm) : 'benchmark';
}

/**
 * The term for a set of boards: the scope's board, or with every board in scope the given boards
 * when they all use one word. A Kilter-only climber reads "Verified"; anyone with a second board
 * reads "Benchmarks". The Profile passes the climber's boards (Edit sections, no answer at hand);
 * the recap passes the boards with a benchmark first sent in its month or year.
 */
export function benchmarkTermOfScope(scopeBoardType: string | null, boardTypes: readonly string[]): BenchmarkTerm {
  if (scopeBoardType) {
    return benchmarkTermOfBoard(scopeBoardType);
  }
  return boardTypes.length > 0 && boardTypes.every((boardType) => benchmarkTermOfBoard(boardType) === 'verified')
    ? 'verified'
    : 'benchmark';
}

function headlineOf(
  rows: readonly LabelledBenchmarkGradeRow[],
  closest: LabelledBenchmarkGradeRow | null,
): BenchmarkHeadline | null {
  if (closest) {
    return { kind: 'progress', grade: closest.label, done: closest.done, total: closest.total };
  }
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row.done > 0 && row.done >= row.total) {
      return { kind: 'complete', grade: row.label };
    }
  }
  // With a send and no grade in progress, some grade is complete: only an answer with no send gets here.
  return null;
}

/**
 * The card and detail screen's model for one answer, or null when there is nothing to show: no
 * setup (no list on the scope's boards, nothing the viewer may see) or not one benchmark sent.
 * Grades are named on the setup's board in the climber's grade format, the benchmark way
 * (`benchmarkGradeLabeller`): "V0" is 4a to 4c together, and 6c+ is its own "V5+".
 */
export function benchmarkModelOf(
  data: ProfileBenchmarksData | null,
  gradeFormat: GradeDisplayFormat,
): BenchmarkModel | null {
  const setup = data?.setup;
  if (!data || !setup) {
    return null;
  }
  const grades = data.grades.map((grade) => ({
    difficulty: grade.difficulty,
    done: grade.done,
    total: grade.total,
    completedOn: grade.completedOn ?? null,
  }));
  const labelOf = benchmarkGradeLabeller(
    grades.map((grade) => grade.difficulty),
    gradeFormat,
    setup.boardType,
  );
  const merged = mergeBenchmarkGradeRows(grades, labelOf);
  const overall = benchmarkTotals(merged);
  if (overall.done === 0) {
    return null;
  }
  // The server's `closest` is on the id scale; the climber reads labels, so it is picked again here.
  const closest = closestBenchmarkGrade(merged);
  const headline = headlineOf(merged, closest);
  if (!headline) {
    return null;
  }
  const rows = merged.map(toItem);
  return {
    term: benchmarkTermOf(setup.benchmarkTerm),
    setup: { boardType: setup.boardType, layoutId: setup.layoutId, angle: setup.angle },
    wall: setup.sizeId != null && setup.setIds ? { sizeId: setup.sizeId, setIds: [...setup.setIds] } : null,
    rows,
    cardRows: benchmarkGradeWindow(rows, benchmarkFocusIndex(merged, closest), BENCHMARK_CARD_ROWS),
    headline,
    overall,
  };
}

/**
 * Every setup in scope with a send, most sends first: the detail screen's picker. Read apart from
 * the model, which is null for a setup with nothing sent, so the picker stays to leave that setup by.
 */
export function benchmarkSetupsOf(data: ProfileBenchmarksData | null): BenchmarkSetupRequest[] {
  return (data?.setups ?? []).map((entry) => ({
    boardType: entry.boardType,
    layoutId: entry.layoutId,
    angle: entry.angle,
  }));
}

/**
 * A setup in words, "Kilter Original · 40°": the board, its layout from the bundled catalogue (left
 * out when this build does not know it), and the angle.
 */
export function benchmarkSetupLabel(setup: BenchmarkSetupRequest): string {
  return `${boardLayoutName(setup.boardType, setup.layoutId)} · ${setupAngleLabel(setup.angle)}`;
}

export function isSameBenchmarkSetup(left: BenchmarkSetupRequest, right: BenchmarkSetupRequest): boolean {
  return left.boardType === right.boardType && left.layoutId === right.layoutId && left.angle === right.angle;
}
