// Which board models the climber can reach on foot right now.
//
// "Reachable" is the distinction the queue has been missing. Skipping a queued
// climb the active board can't draw (#5099) is right when that board is in
// another city — it renders nothing and lights nothing. It is wrong when the
// board is the other wall in the same room, because at a multi-wall gym mixing
// the two is the deliberate act, and skipping silently deletes half the session.
//
// Expressed as a SET of board-model keys rather than a "is this the sibling
// wall" boolean on purpose: that shape is also what a gym-wide mode wants
// (#5349). Today the set is the gym's roster; later it is whatever walls the
// climber has selected. Neither the navigation selectors nor the add gate ever
// learn what a gym is.

import { useMemo } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { configKey } from '@boardsesh/queue';
import { useGymBoards } from '../../lib/graphql/hooks/use-gym-boards';

/**
 * Board-model keys for the other walls at the active board's gym.
 *
 * The active board is excluded — it is reachable by definition, and leaving it
 * in would mark its own climbs as "on another wall". A board with no gym (a home
 * wall) has no siblings, so the set is empty and every consumer falls back to
 * today's behaviour.
 *
 * The set identity is stable while the roster is, because it feeds the memo that
 * decides the next swipe target.
 */
export function useReachableBoardKeys(activeBoard: UserBoard | null | undefined): ReadonlySet<string> {
  return useGymWallKeys(activeBoard).keys;
}

export type GymWallKeys = {
  /** The same set `useReachableBoardKeys` returns. */
  keys: ReadonlySet<string>;
  /**
   * Whether the listing behind `keys` has loaded, so a model missing from it is
   * not just a listing still on its way. True at once for a board at no gym,
   * which has no listing to wait for. False while it loads or after a fetch that
   * failed, while it is only the stand-in built from the climber's own boards,
   * and when the answer leaves out the active board itself: a private gym answers
   * with no boards, and a listing without the board the climber stands at is not
   * this room's.
   *
   * Loaded is not complete. The server lists a gym's unlisted and private walls
   * to the gym's editors only, and the client hides board types not launched for
   * this climber, so a loaded listing can still leave out a wall in this room.
   */
  listingKnown: boolean;
};

/**
 * `useReachableBoardKeys`, plus whether the listing behind it has loaded. For a
 * caller that must not read "not loaded yet" as "not at this gym": a tick reads
 * it to decide whether it leaves the session, and a wrong "leave" is written to
 * the server for good.
 */
export function useGymWallKeys(activeBoard: UserBoard | null | undefined): GymWallKeys {
  const gymUuid = activeBoard?.gymUuid ?? null;
  const { data: gymBoards, isPlaceholderData } = useGymBoards(gymUuid);
  const listingKnown =
    !!activeBoard &&
    (gymUuid == null || (!isPlaceholderData && gymBoards?.some((board) => board.uuid === activeBoard.uuid) === true));

  const keys = useMemo(() => {
    const reachableKeys = new Set<string>();
    if (!gymBoards || !activeBoard) {
      return reachableKeys;
    }

    for (const board of gymBoards) {
      if (board.uuid === activeBoard.uuid) {
        continue;
      }
      // Two boards of the same model are one key. That is the right grain here:
      // the question is "can the climber walk to something that draws this
      // climb", and either board answers it.
      //
      // A sibling that SHARES the active board's model stays in the set, which
      // looks redundant and is not. `configKey` is board name + layout, with no
      // size, so a gym with a Kilter 12x12 beside a Kilter 12x14 produces one
      // key for both — and that pair is the single most common multi-board gym
      // there is. Dropping the key because it matches the active board would
      // send exactly those climbs back to being skipped, and to Switch to
      // {board} in the player, which is the case this whole change exists for.
      //
      // Nothing downstream misreads it: a climb this board CAN draw is
      // 'compatible' and never reaches the reachability question, and the add
      // gate checks the accepted set — which always contains the active board —
      // first.
      reachableKeys.add(configKey({ boardName: board.boardType, layoutId: board.layoutId }));
    }
    return reachableKeys;
  }, [gymBoards, activeBoard]);

  return useMemo(() => ({ keys, listingKnown }), [keys, listingKnown]);
}
