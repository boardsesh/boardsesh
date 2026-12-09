import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';

export type BoardIdentity = {
  boardType: string;
  layoutId: number;
};

export type DifficultyBand = {
  minDifficultyId: number;
  maxDifficultyId: number;
};

/** A send already joined to its trusted crowd grade, never its personal grade. */
export type TrustedSend = BoardIdentity & {
  climbedAt: string | number | Date;
  grade: number | null;
};

export type BoardLevel = DifficultyBand & {
  source: 'usual_range' | 'best_send' | 'picked';
  bestDifficultyId: number | null;
};

export type CrowdGradeInput = {
  boardType: string;
  angle: number;
  universalGrade?: number | null;
  localGrade?: number | null;
  confidence?: string | null;
  /** A positive, finite manufacturer's benchmark grade, not a truthy flag. */
  benchmarkDifficulty?: number | null;
  catalogDifficulty?: number | null;
  setAngle?: number | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_DAYS = 90;
const MAX_SEND_DAYS = 10;
const MIN_SEND_DAYS = 3;
const MIN_TRUSTED_SENDS = 10;

/** Sizes, hold sets and angles are configurations of the same board identity. */
export function boardKey(board: BoardIdentity): string {
  return `${board.boardType}:${board.layoutId}`;
}

function isKnownDifficulty(boardType: string, difficultyId: number | null | undefined): difficultyId is number {
  const grades = getBoulderGradesForBoard(boardType);
  return (
    difficultyId != null &&
    Number.isFinite(difficultyId) &&
    difficultyId >= grades[0].difficulty_id &&
    difficultyId <= grades[grades.length - 1].difficulty_id &&
    grades.some((grade) => grade.difficulty_id === Math.round(difficultyId))
  );
}

/**
 * The surfaced crowd model is trusted only at confirmed/provisional angles.
 * MoonBoard has a narrow fallback: a real benchmark's catalog grade at its set
 * angle. Estimates, personal grades and ordinary setter grades never qualify.
 */
export function crowdGrade(input: CrowdGradeInput): number | null {
  const modelGrade = input.universalGrade ?? input.localGrade;
  if (
    (input.confidence === 'confirmed' || input.confidence === 'provisional') &&
    isKnownDifficulty(input.boardType, modelGrade)
  ) {
    return modelGrade;
  }

  if (
    input.boardType === 'moonboard' &&
    Number.isFinite(input.angle) &&
    input.angle === input.setAngle &&
    input.benchmarkDifficulty != null &&
    Number.isFinite(input.benchmarkDifficulty) &&
    input.benchmarkDifficulty > 0 &&
    isKnownDifficulty(input.boardType, input.catalogDifficulty)
  ) {
    return input.catalogDifficulty;
  }
  return null;
}

function timestamp(date: string | number | Date): number {
  return typeof date === 'number' ? date : new Date(date).getTime();
}

function eligibleSends(sends: readonly TrustedSend[], board: BoardIdentity, now: number): TrustedSend[] {
  const key = boardKey(board);
  return sends.filter(
    (send) =>
      boardKey(send) === key &&
      isKnownDifficulty(board.boardType, send.grade) &&
      Number.isFinite(timestamp(send.climbedAt)) &&
      timestamp(send.climbedAt) <= now,
  );
}

/**
 * P25–P75 (nearest rank) of each day's hardest send over the latest ten UTC
 * climbing days in ninety days. The selected days need ten trusted sends in
 * total and at least three days. Repeat sends count toward that sample; a day's
 * volume never weights its percentile. Imports use climbedAt, not import time.
 * Endpoints round to displayed difficulty IDs, matching recommendation filters.
 * The caller supplies only the viewer's permitted records; privacy is an I/O rule.
 */
export function usualRange(
  sends: readonly TrustedSend[],
  board: BoardIdentity,
  options: { now: number | Date },
): DifficultyBand | null {
  const now = timestamp(options.now);
  if (!Number.isFinite(now)) return null;
  const cutoff = now - LOOKBACK_DAYS * DAY_MS;
  const days = new Map<string, { hardest: number; sends: number }>();
  for (const send of eligibleSends(sends, board, now)) {
    const climbedAt = timestamp(send.climbedAt);
    if (climbedAt < cutoff) continue;
    const day = new Date(climbedAt).toISOString().slice(0, 10);
    const grade = send.grade!;
    const previous = days.get(day);
    days.set(day, { hardest: Math.max(previous?.hardest ?? grade, grade), sends: (previous?.sends ?? 0) + 1 });
  }

  const selectedDays = [...days.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .slice(0, MAX_SEND_DAYS)
    .map(([, day]) => day);
  if (
    selectedDays.length < MIN_SEND_DAYS ||
    selectedDays.reduce((count, day) => count + day.sends, 0) < MIN_TRUSTED_SENDS
  ) {
    return null;
  }
  const hardest = selectedDays.map((day) => day.hardest).sort((left, right) => left - right);
  return {
    minDifficultyId: Math.round(hardest[Math.ceil(hardest.length * 0.25) - 1]),
    maxDifficultyId: Math.round(hardest[Math.ceil(hardest.length * 0.75) - 1]),
  };
}

/** Build an inclusive V-label band in the board's own grade taxonomy. */
export function gradeBandForBoard(
  boardType: string,
  difficultyId: number,
  gradesBelow: number,
  gradesAbove: number,
): DifficultyBand | null {
  if (
    !isKnownDifficulty(boardType, difficultyId) ||
    !Number.isInteger(gradesBelow) ||
    gradesBelow < 0 ||
    !Number.isInteger(gradesAbove) ||
    gradesAbove < 0
  ) {
    return null;
  }
  const grades = getBoulderGradesForBoard(boardType);
  const selected = grades.find((grade) => grade.difficulty_id === Math.round(difficultyId));
  if (!selected) return null;
  const vNumber = Number(selected.v_grade.slice(1));
  const band = grades.filter((grade) => {
    const gradeV = Number(grade.v_grade.slice(1));
    return gradeV >= vNumber - gradesBelow && gradeV <= vNumber + gradesAbove;
  });
  if (band.length === 0) return null;
  return {
    minDifficultyId: Math.min(...band.map((grade) => grade.difficulty_id)),
    maxDifficultyId: Math.max(...band.map((grade) => grade.difficulty_id)),
  };
}

/** Usual range, then this board's best trusted send, then its picked level. */
export function levelForBoard(
  sends: readonly TrustedSend[],
  board: BoardIdentity,
  options: {
    now: number | Date;
    /** Trusted all-time best from a bounded aggregate, including older sends. */
    bestDifficultyId?: number | null;
    pickedLevel?: DifficultyBand | null;
  },
): BoardLevel | null {
  const now = timestamp(options.now);
  if (!Number.isFinite(now)) return null;
  let bestDifficultyId = isKnownDifficulty(board.boardType, options.bestDifficultyId) ? options.bestDifficultyId : null;
  for (const send of eligibleSends(sends, board, now)) {
    if (bestDifficultyId === null || send.grade! > bestDifficultyId) bestDifficultyId = send.grade!;
  }
  const range = usualRange(sends, board, { now });
  if (range) return { ...range, source: 'usual_range', bestDifficultyId };
  const bestBand = bestDifficultyId === null ? null : gradeBandForBoard(board.boardType, bestDifficultyId, 2, 1);
  if (bestBand) return { ...bestBand, source: 'best_send', bestDifficultyId };

  const picked = options.pickedLevel;
  if (
    picked &&
    isKnownDifficulty(board.boardType, picked.minDifficultyId) &&
    isKnownDifficulty(board.boardType, picked.maxDifficultyId) &&
    picked.minDifficultyId <= picked.maxDifficultyId
  ) {
    return { ...picked, source: 'picked', bestDifficultyId: null };
  }
  return null;
}
