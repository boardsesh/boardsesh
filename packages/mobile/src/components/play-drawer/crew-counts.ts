import type { FollowingClimbAscentsSummary } from '@boardsesh/shared-schema';

export type CrewCounts = {
  climbers: number;
  senders: number;
  climbersAtAngle: number;
  sendersAtAngle: number;
};

/**
 * The server's counts for the climbers the viewer follows, read for the board's
 * angle: the "2 crew sent" on the Logbook line. Null while there is no answer and
 * when nobody followed has logged the climb, so callers can drop the crew mention
 * with one check.
 */
export function deriveCrewCounts(
  result: { summary: FollowingClimbAscentsSummary } | undefined,
  boardAngle: number,
): CrewCounts | null {
  if (!result || result.summary.climberCount === 0) {
    return null;
  }
  const atAngle = result.summary.byAngle.find((entry) => entry.angle === boardAngle);
  return {
    climbers: result.summary.climberCount,
    senders: result.summary.senderCount,
    climbersAtAngle: atAngle?.climberCount ?? 0,
    sendersAtAngle: atAngle?.senderCount ?? 0,
  };
}
