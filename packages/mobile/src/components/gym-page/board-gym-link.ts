import type { Gym, UserBoard } from '@boardsesh/shared-schema';

// Whether a surface showing a board may link to its gym's page: Home's "Your
// board" card, the Climbs "New here?" caption and the wall panel's title.
// The same rule as the board detail sheet's inline check (BoardDetailSheet.tsx).

/** The gym fields a board carries (`UserBoard`). */
export type BoardGymFields = {
  gymUuid?: string | null;
  gymName?: string | null;
  gymIsListed?: boolean | null;
};

export type BoardGymLink = { gymUuid: string; gymName: string };

/**
 * The gym to link to, or null. Needs the gym's uuid and a name to print, so a
 * board stored before it had gym fields (an offline read of an old copy) gets no
 * link instead of a dead one. `gymIsListed` is the gym's `is_listed` flag: false
 * means it opted out of directory, map and feed discovery. Leaving those out
 * mirrors the board detail sheet's "At {gym}" row. Most board reads don't select
 * `gymIsListed` (null or undefined), and those keep the link.
 */
export function boardGymLink(board: BoardGymFields | null | undefined): BoardGymLink | null {
  const gymUuid = board?.gymUuid?.trim();
  const gymName = board?.gymName?.trim();
  if (!gymUuid || !gymName || board?.gymIsListed === false) {
    return null;
  }
  return { gymUuid, gymName };
}

/**
 * Whether the board is at a real gym that is on the map. A home wall with a typed location has a private gym of its
 * owner's on the server (`createBoard`), so this is the server's rule for home walls (`homeWallCondition` in
 * friends-board-listing.ts), and unlisted gyms are out as well. Anything unknown is a no.
 */
export function isListedBoardGym(
  gym: Pick<Gym, 'isPublic' | 'isListed' | 'ownerId'> | null | undefined,
  { ownerId }: Pick<UserBoard, 'ownerId'>,
): boolean {
  if (!gym?.isListed) {
    return false;
  }
  return gym.isPublic || (!!gym.ownerId && !!ownerId && gym.ownerId !== ownerId);
}
