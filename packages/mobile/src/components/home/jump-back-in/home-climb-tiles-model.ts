import { isQuietSession, type LiveCardModel } from '../../live-sessions/live-session-model';

/** The running session, as far as this phone knows it. */
export type HomeSessionState = {
  /** Null until the count is known. */
  sends: number | null;
  /** The one other climber in it. Null when alone, or with more than one. */
  partnerName: string | null;
};

export type HomeClimbTilesState =
  | { kind: 'loading' }
  /** The stored board could not be read. */
  | { kind: 'failed' }
  | { kind: 'noBoard' }
  /** `climbingHere` is 0 for nobody, and while the climber is in a session themselves. */
  | { kind: 'board'; session: HomeSessionState | null; climbingHere: number };

/** How many climbers are in a session on this board, and the biggest of those sessions. */
export type ClimbingHere = { count: number; session: LiveCardModel };

/** Null for nobody, and when the climber is in one of the sessions themselves, on this phone or another. */
export function climbingHere(sessions: readonly LiveCardModel[], boardUuid: string): ClimbingHere | null {
  const here = sessions.filter((session) => session.boardUuid === boardUuid && !isQuietSession(session));
  const [first] = here;
  if (!first || here.some(({ viewerIsMember }) => viewerIsMember)) {
    return null;
  }
  return {
    count: here.reduce((sum, { participantCount }) => sum + participantCount, 0),
    session: here.reduce((most, session) => (session.participantCount > most.participantCount ? session : most), first),
  };
}
