// Whether a surface showing a board may link to its gym's page: Home's "Your
// board" card, the Climbs "New here?" caption and the wall panel's other boards.
// The board detail sheet applies the same rule inline.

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
 * link instead of a dead one. `gymIsListed === false` is the server's private-gym
 * signal: the page would only answer not-found, so it gets none either. Most board
 * reads leave `gymIsListed` out (null or undefined), and those keep the link.
 */
export function boardGymLink(board: BoardGymFields | null | undefined): BoardGymLink | null {
  const gymUuid = board?.gymUuid?.trim();
  const gymName = board?.gymName?.trim();
  if (!gymUuid || !gymName || board?.gymIsListed === false) {
    return null;
  }
  return { gymUuid, gymName };
}
