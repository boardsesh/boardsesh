import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { clampDifficultyId, getBoulderGradeById, resolveCrowdDifficultyId } from '../../../lib/boardsesh-grade-display';

/** A log and the grade it counts for. */
export type GradedTick = {
  tick: SessionDetailTick;
  /** -1 when nobody has graded the climb. */
  difficulty: number;
  /** As the server writes grades, for `formatGrade` and the grade's colour. */
  gradeName: string | null;
};

/** The climber's own grade counts. A log without one takes the crowd's. */
export function gradedTick(tick: SessionDetailTick, boardseshActive: boolean): GradedTick {
  const crowd = tick.difficulty == null ? resolveCrowdDifficultyId(tick, boardseshActive) : null;
  if (crowd == null) {
    return { tick, difficulty: tick.difficulty ?? -1, gradeName: tick.difficultyName ?? null };
  }
  const grade = getBoulderGradeById(clampDifficultyId(crowd), tick.boardType);
  return { tick, difficulty: crowd, gradeName: grade?.difficulty_name ?? null };
}

const isSent = ({ status }: SessionDetailTick) => status !== 'attempt';
/** The first one listed wins a tie. */
const harder = (best: GradedTick | null, next: GradedTick) =>
  best && best.difficulty >= next.difficulty ? best : next;

/** The one that counts for the hardest grade. Null without any. */
export function hardestOf(ticks: readonly SessionDetailTick[], boardseshActive: boolean): GradedTick | null {
  return ticks.map((tick) => gradedTick(tick, boardseshActive)).reduce<GradedTick | null>(harder, null);
}

/** The hardest climb anyone sent. Null when nobody sent one. */
export function hardestSendOf(ticks: readonly SessionDetailTick[], boardseshActive: boolean): GradedTick | null {
  return hardestOf(ticks.filter(isSent), boardseshActive);
}

export type SessionStanding = {
  participant: SessionFeedParticipant;
  /** Their hardest send. */
  best: GradedTick | null;
  /** Without a send, the hardest climb they tried. */
  tried: GradedTick | null;
};

/** Who did what, first the one with the most sends, then flashes, then the hardest send, then the fewest tries. */
export function sessionStandings(
  participants: readonly SessionFeedParticipant[],
  ticks: readonly SessionDetailTick[],
  boardseshActive: boolean,
): SessionStanding[] {
  const bestByClimber = new Map<string, GradedTick>();
  const triedByClimber = new Map<string, GradedTick>();
  for (const tick of ticks) {
    const byClimber = isSent(tick) ? bestByClimber : triedByClimber;
    byClimber.set(tick.userId, harder(byClimber.get(tick.userId) ?? null, gradedTick(tick, boardseshActive)));
  }
  return participants
    .map((participant) => {
      const best = bestByClimber.get(participant.userId) ?? null;
      return { participant, best, tried: best ? null : (triedByClimber.get(participant.userId) ?? null) };
    })
    .sort(
      (first, second) =>
        second.participant.sends - first.participant.sends ||
        second.participant.flashes - first.participant.flashes ||
        (second.best?.difficulty ?? -1) - (first.best?.difficulty ?? -1) ||
        first.participant.attempts - second.participant.attempts,
    );
}
