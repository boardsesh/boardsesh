import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import { boardGymLink, type BoardGymLink } from '../../gym-page/board-gym-link';

export type HomeGym = BoardGymLink & {
  /** The board on the board card, with the gym it is known to be at. */
  board: UserBoard;
};

/**
 * The gym of the board on the board card. The stored board can lack its gym (a cold start reads a trimmed copy), and
 * then the climber's own copy of it has it. Null on a wall with no gym. A home wall can have one all the same: ask
 * `isGymForHome` too.
 */
export function homeGym(board: UserBoard | null, boards: readonly UserBoard[]): HomeGym | null {
  if (!board) {
    return null;
  }
  const known = boards.find(({ uuid }) => uuid === board.uuid);
  const placed: UserBoard = {
    ...board,
    gymUuid: board.gymUuid ?? known?.gymUuid,
    gymName: board.gymName ?? known?.gymName,
    ownerId: board.ownerId ?? known?.ownerId ?? null,
  };
  const link = boardGymLink(placed);
  return link && { ...link, board: placed };
}

/**
 * Whether the board is at a real gym that is on the map. A home wall with a typed location has a private gym of its
 * owner's on the server (`createBoard`), so this is the server's rule for home walls (`homeWallCondition` in
 * friends-board-listing.ts), and unlisted gyms are out as well. Anything unknown is a no.
 */
export function isGymForHome(
  gym: Pick<Gym, 'isPublic' | 'isListed' | 'ownerId'> | null | undefined,
  { ownerId }: Pick<UserBoard, 'ownerId'>,
): boolean {
  if (!gym?.isListed) {
    return false;
  }
  return gym.isPublic || (!!gym.ownerId && !!ownerId && gym.ownerId !== ownerId);
}
