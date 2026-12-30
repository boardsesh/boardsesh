import { formatBoardDisplayName } from '@boardsesh/board-config';
import type { SessionUser, UserBoard } from '@boardsesh/shared-schema';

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
  | { kind: 'board'; summary: HomeBoardSummary; session: HomeBoardSession | null };

type SummaryBoard = Pick<UserBoard, 'name' | 'boardType' | 'gymName' | 'sizeName' | 'angle'>;

export function homeBoardSummary(board: SummaryBoard): HomeBoardSummary {
  const name = board.name.trim() || formatBoardDisplayName(board.boardType);
  const gymName = board.gymName?.trim();
  // A gym board is often named after its gym; the size says more than the name twice.
  const place = gymName && gymName !== name ? gymName : board.sizeName;
  const angle = board.angle == null ? null : `${board.angle}°`;
  return { name, detail: [place, angle].filter((part): part is string => !!part).join(' · ') };
}

/** The other climber in a session of two. One climber on two devices counts once. */
export function sessionPartnerName(
  users: readonly Pick<SessionUser, 'id' | 'userId' | 'username'>[],
  viewerUserId: string | null | undefined,
): string | null {
  if (!viewerUserId) {
    return null;
  }
  const others = new Map(
    users.filter((user) => user.userId !== viewerUserId).map((user) => [user.userId ?? user.id, user.username]),
  );
  const [name] = others.values();
  return others.size === 1 && name ? name : null;
}
