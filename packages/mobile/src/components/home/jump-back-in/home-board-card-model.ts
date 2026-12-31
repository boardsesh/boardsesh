import { formatBoardDisplayName, toBoardName } from '@boardsesh/board-config';
import { getProductSize } from '@boardsesh/board-constants';
import type { UserBoard } from '@boardsesh/shared-schema';
import { isQuietSession, type LiveCardModel } from '../../live-sessions/live-session-model';

/** What the card says about the board. */
export type HomeBoardSummary = {
  name: string;
  /** "Blochaus · 40°", or "12 x 10 · 35°" on a wall with no gym. Never cut: it holds the angle. */
  detail: string;
};

/** The running session, as far as this phone knows it. */
export type HomeBoardSession = {
  /** Null until the count is known. */
  sends: number | null;
  /** The one other climber in it. Null when alone, or with more than one. */
  partnerName: string | null;
};

export type HomeBoardCardState =
  | { kind: 'loading' }
  /** The stored board could not be read. */
  | { kind: 'failed' }
  | { kind: 'noBoard' }
  /** `climbingHere` is 0 for nobody, and while the climber is in a session themselves. */
  | { kind: 'board'; summary: HomeBoardSummary; session: HomeBoardSession | null; climbingHere: number };

type SummaryBoard = Pick<UserBoard, 'name' | 'boardType' | 'gymName' | 'sizeId' | 'sizeName' | 'angle'>;

/** The server sends no `sizeName`, so the size comes from the board table in the app. */
function sizeNameOf({ boardType, sizeId, sizeName }: SummaryBoard): string | null {
  const boardName = toBoardName(boardType);
  return sizeName || (boardName && getProductSize(boardName, sizeId)?.name) || null;
}

/**
 * The stored board can lack its name and gym (a cold start reads a trimmed
 * copy), so they come from the climber's own boards when those are known.
 */
export function withKnownPlace(board: UserBoard, boards: readonly UserBoard[]): UserBoard {
  if (board.name.trim() && board.gymName) {
    return board;
  }
  const known = boards.find(({ uuid }) => uuid === board.uuid);
  return known ? { ...board, name: board.name.trim() || known.name, gymName: board.gymName ?? known.gymName } : board;
}

export function homeBoardSummary(board: SummaryBoard): HomeBoardSummary {
  const name = board.name.trim() || formatBoardDisplayName(board.boardType);
  const gymName = board.gymName?.trim();
  // A gym board is often named after its gym; the size says more than the name twice.
  const place = gymName && gymName !== name ? gymName : sizeNameOf(board);
  const angle = board.angle == null ? null : `${board.angle}°`;
  return { name, detail: [place, angle].filter((part): part is string => !!part).join(' · ') };
}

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
