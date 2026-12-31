import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import type { BoardLevel as ApiBoardLevel } from '@boardsesh/shared-schema/generated';

/**
 * The rules behind a climber's level on a board, with no database access. What
 * counts as evidence is decided in `./level-for-board`; docs/data/board-level.md
 * has the reasons.
 */

/** A board is its type and layout. Sizes, hold sets and angles are the same board. */
export type LevelBoard = { boardType: string; layoutId: number };

/** Inclusive, in difficulty ids, and always whole V grades. */
export type DifficultyBand = { minDifficultyId: number; maxDifficultyId: number };

export type BoardLevelSource = 'USUAL_RANGE' | 'BEST_SEND' | 'PICKED';

export type BoardLevel = DifficultyBand & {
  source: BoardLevelSource;
  /** The hardest trusted send on this board, at any time. Null when the level was picked: a pick reads no sends. */
  bestDifficultyId: number | null;
};

/** A level as the API says it. */
export function describeBoardLevel({ boardType, layoutId }: LevelBoard, level: BoardLevel): ApiBoardLevel {
  const { minDifficultyId, maxDifficultyId, source, bestDifficultyId } = level;
  return {
    boardType,
    layoutId,
    minGrade: minDifficultyId,
    maxGrade: maxDifficultyId,
    source,
    bestGrade: bestDifficultyId,
  };
}

/** One UTC day with at least one trusted send on the board. */
export type SendDay = {
  /** YYYY-MM-DD */
  day: string;
  hardestDifficulty: number;
  sendCount: number;
};

const LOOKBACK_DAYS = 90;
const MAX_SEND_DAYS = 10;
const MIN_SEND_DAYS = 3;
const MIN_TRUSTED_SENDS = 10;
const GRADES_BELOW_BEST = 2;
const GRADES_ABOVE_BEST = 1;
const DAY_MS = 24 * 60 * 60 * 1000;

function vNumberOf(boardType: string, difficulty: number): number | null {
  const rounded = Math.round(difficulty);
  const grade = getBoulderGradesForBoard(boardType).find((entry) => entry.difficulty_id === rounded);
  return grade ? Number(grade.v_grade.slice(1)) : null;
}

/** Every difficulty id from V`lowestV` to V`highestV`, by the board's own V labels. */
function wholeGrades(boardType: string, lowestV: number, highestV: number): DifficultyBand | null {
  const difficultyIds = getBoulderGradesForBoard(boardType)
    .filter((grade) => {
      const vNumber = Number(grade.v_grade.slice(1));
      return vNumber >= lowestV && vNumber <= highestV;
    })
    .map((grade) => grade.difficulty_id);
  if (difficultyIds.length === 0) {
    return null;
  }
  return { minDifficultyId: Math.min(...difficultyIds), maxDifficultyId: Math.max(...difficultyIds) };
}

/** Nearest rank: the value at least `share` of the sorted list is at or below. */
function percentile(sortedAscending: readonly number[], share: number): number {
  return sortedAscending[Math.ceil(sortedAscending.length * share) - 1];
}

/**
 * The 25th to 75th percentile of each day's hardest trusted send, over the last
 * ten such days in 90 days. Null with fewer than three days or ten sends. A day
 * counts once, however many climbs it holds.
 */
export function usualRange(sendDays: readonly SendDay[], boardType: string, now: Date): DifficultyBand | null {
  const today = now.toISOString().slice(0, 10);
  const oldestDay = new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS).toISOString().slice(0, 10);
  const latestDays = sendDays
    .filter(({ day }) => day >= oldestDay && day <= today)
    .sort((left, right) => right.day.localeCompare(left.day))
    .slice(0, MAX_SEND_DAYS);
  const trustedSends = latestDays.reduce((total, { sendCount }) => total + sendCount, 0);
  if (latestDays.length < MIN_SEND_DAYS || trustedSends < MIN_TRUSTED_SENDS) {
    return null;
  }
  const hardest = latestDays.map(({ hardestDifficulty }) => hardestDifficulty).sort((left, right) => left - right);
  const lowestV = vNumberOf(boardType, percentile(hardest, 0.25));
  const highestV = vNumberOf(boardType, percentile(hardest, 0.75));
  return lowestV === null || highestV === null ? null : wholeGrades(boardType, lowestV, highestV);
}

/** The usual range, else two grades below the best trusted send to one above, else null. */
export function levelFromSends(sendDays: readonly SendDay[], boardType: string, now: Date): BoardLevel | null {
  if (sendDays.length === 0) {
    return null;
  }
  const bestDifficultyId = Math.round(Math.max(...sendDays.map(({ hardestDifficulty }) => hardestDifficulty)));
  const range = usualRange(sendDays, boardType, now);
  if (range) {
    return { ...range, source: 'USUAL_RANGE', bestDifficultyId };
  }
  const bestV = vNumberOf(boardType, bestDifficultyId);
  const aroundBest =
    bestV === null ? null : wholeGrades(boardType, bestV - GRADES_BELOW_BEST, bestV + GRADES_ABOVE_BEST);
  return aroundBest ? { ...aroundBest, source: 'BEST_SEND', bestDifficultyId } : null;
}

/** The band with one more V grade on top, or as it is at the top of the grade table. */
export function withGradeAbove(boardType: string, band: DifficultyBand): DifficultyBand {
  const { minDifficultyId, maxDifficultyId } = band;
  const highestV = vNumberOf(boardType, maxDifficultyId);
  const gradeAbove = highestV === null ? null : wholeGrades(boardType, highestV + 1, highestV + 1);
  return { minDifficultyId, maxDifficultyId: gradeAbove?.maxDifficultyId ?? maxDifficultyId };
}

/** A picked band widened to whole V grades, or null when it isn't one the board has. */
export function pickedBand(
  boardType: string,
  { minDifficultyId, maxDifficultyId }: DifficultyBand,
): DifficultyBand | null {
  const lowestV = vNumberOf(boardType, minDifficultyId);
  const highestV = vNumberOf(boardType, maxDifficultyId);
  if (lowestV === null || highestV === null || minDifficultyId > maxDifficultyId) {
    return null;
  }
  return wholeGrades(boardType, lowestV, highestV);
}
