// Whether a surface showing a board may link to its gym's page: Home's "Your
// board" card, the Climbs "New here?" caption and the wall panel's other boards.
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
