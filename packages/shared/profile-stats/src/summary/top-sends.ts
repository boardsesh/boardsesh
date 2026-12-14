import { climbAngleKeyOf, compareCodePoints, isSendStatus } from './facts';
import { compareGradesHardestFirst, gradeOf } from './grade-scale';
import type { PreparedTick } from './prepared-tick';

export const TOP_SENDS_LIMIT = 12;

/**
 * One climb at one angle on the top-sends shelf. Carries the climb identity a
 * board thumbnail is keyed on; the producer joins the climb's frames for these
 * few entries rather than for every fact.
 */
export type ProfileTopSend = {
  boardType: string;
  layoutId: number | null;
  climbUuid: string;
  climbName: string | null;
  angle: number;
  /** The direction of the send shown: the hardest one, the latest on a tie. */
  isMirror: boolean;
  /** The hardest grade it was sent at. */
  difficulty: number;
  /** `flash` when any send of it at this angle in scope was a flash. */
  status: 'flash' | 'send';
  /** ISO 8601 instant of the send shown. */
  climbedAt: string;
  /** Local date of the send shown, `YYYY-MM-DD`. */
  date: string;
};

type Candidate = { best: PreparedTick; difficulty: number; boardType: string; flashed: boolean; key: string };

/**
 * The hardest graded sends in scope, one entry per climb and angle (each angle
 * is its own board render and its own grade), hardest first
 * (`compareGradesHardestFirst`) and the most recent first on a tie. Ungraded
 * sends cannot be ranked and are left out.
 */
export function buildTopSends(ticks: readonly PreparedTick[], limit: number = TOP_SENDS_LIMIT): ProfileTopSend[] {
  const candidates = new Map<string, Candidate>();
  // Ticks arrive oldest first, so `>=` keeps the latest send at the top grade.
  for (const tick of ticks) {
    const { fact } = tick;
    const difficulty = gradeOf(fact);
    if (difficulty === null || !isSendStatus(fact.status)) {
      continue;
    }
    const key = climbAngleKeyOf(fact);
    const candidate = candidates.get(key);
    const flashed = fact.status === 'flash';
    if (!candidate) {
      candidates.set(key, { best: tick, difficulty, boardType: fact.boardType, flashed, key });
      continue;
    }
    candidate.flashed ||= flashed;
    if (difficulty >= candidate.difficulty) {
      candidate.best = tick;
      candidate.difficulty = difficulty;
    }
  }
  return [...candidates.values()]
    .sort(
      (left, right) =>
        compareGradesHardestFirst(left, right) ||
        right.best.climbedMs - left.best.climbedMs ||
        compareCodePoints(left.key, right.key),
    )
    .slice(0, Math.max(0, limit))
    .map(({ best, difficulty, flashed }) => ({
      boardType: best.fact.boardType,
      layoutId: best.fact.layoutId,
      climbUuid: best.fact.climbUuid,
      climbName: best.fact.climbName,
      angle: best.fact.angle,
      isMirror: best.fact.isMirror,
      difficulty,
      status: flashed ? 'flash' : 'send',
      climbedAt: new Date(best.climbedMs).toISOString(),
      date: best.date,
    }));
}
