import { isBoardLockedForViewer, type BoardLockComp, type BoardLockViewer } from '@boardsesh/comp-scoring';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations/comp-live';
import type { CompStaffRole, CompSummary } from '@boardsesh/graphql/operations/comps';
import { EMPTY_WALL_CONTROL, type WallControlModel, type WallControlState } from './wall-control';

// The wall button's comp state (epic #8916, slice 7). While a category of a comp
// on this board is live, a climber who is not the comp's staff sees "Comp on this
// board" where the button would connect, put a climb up, relay or take the wall,
// and a tap opens the Comp sheet. A break, the time between categories and the
// time before and after the comp leave the button alone.
//
// The same rule holds every other path that lights or takes the board (the
// bulbs, Put on {board}, the swipe to drive, creating a climb, the lock screen's
// reconnect, the wall display), through `comp-board-hold`; a link a climber
// already held when the category went live is let go (`CompBoardHoldRuntime`).
//
// It is an app rule, said honestly: nothing here stops another app or an older
// Boardsesh from connecting, and the copy never says "locked". Two people are
// never held back: the comp's staff (hosts and judges, by a staff row or a gym
// role) and the comp's lighting device (the phone the host marks, slice 6).
// When the rule cannot tell whether the climber is staff yet (their role is
// loading, parked offline, or the read failed), or the phone cannot hear the
// comp's stream, nothing is held.

/**
 * Who is looking, as far as the comp rule needs to know.
 *
 * - `signed_out`: nobody to be staff.
 * - `pending`: signed in, but whether they are the comp's staff is not known
 *   yet (still loading, or the read failed). Treated as staff: never held back.
 * - `known`: signed in, with their role on this comp (null for a climber).
 */
export type CompWallViewer =
  | { kind: 'signed_out' }
  | { kind: 'pending' }
  | { kind: 'known'; userId: string; role: CompStaffRole | null };

/**
 * Who is looking at the board's comp. `gymComps` is the gym's list as this
 * viewer reads it (each comp carries their `viewerRole`), or undefined until it
 * has loaded or when the read failed: then the viewer is `pending`, never a
 * climber, so staff are not held back by a slow or failed read.
 */
export function resolveCompWallViewer({
  authLoading,
  isAuthenticated,
  viewerUserId,
  gymComps,
  compUuid,
}: {
  authLoading: boolean;
  isAuthenticated: boolean;
  viewerUserId: string | null;
  gymComps: readonly Pick<CompSummary, 'uuid' | 'viewerRole'>[] | undefined;
  compUuid: string | null;
}): CompWallViewer {
  if (authLoading) {
    return { kind: 'pending' };
  }
  if (!isAuthenticated) {
    return { kind: 'signed_out' };
  }
  if (viewerUserId === null || gymComps === undefined || compUuid === null) {
    return { kind: 'pending' };
  }
  const role = gymComps.find((summary) => summary.uuid === compUuid)?.viewerRole ?? null;
  return { kind: 'known', userId: viewerUserId, role };
}

export type CompWallSnapshot = Pick<CompLiveSnapshot, 'phase'> & {
  comp: Pick<CompLiveSnapshot['comp'], 'uuid' | 'gymUuid' | 'boardUuid'> & {
    categories: readonly Pick<CompLiveSnapshot['comp']['categories'][number], 'status'>[];
  };
};

export type CompWallGateInput = {
  /** The mobile `gym-comps` flag. Off, the rule is a no-op. */
  flagEnabled: boolean;
  /** The board the wall button lights (the active board). */
  boardUuid: string | null;
  /** That board's comp snapshot (`boardComp`), or null. */
  snapshot: CompWallSnapshot | null;
  viewer: CompWallViewer;
  /** This device is the comp's lighting device (marked by the host, slice 6). */
  lightingDevice: boolean;
  /**
   * The phone cannot hear the comp's stream (no signal, the backend
   * unreachable, Offline mode): the snapshot may be hours old, so a pause or
   * the end never arrived. The rule fails open.
   */
  offline: boolean;
};

/** The comp holding the board, for the Comp sheet the tap opens. */
export type CompWallGate = { compUuid: string; gymUuid: string; boardUuid: string };

/**
 * The one comp rule for the wall button: the comp holding this board for this
 * viewer, or null when the button is the normal one. Reads the shared lock rule
 * (`isBoardLockedForViewer`): a category `live` holds the board, `paused` frees
 * it, staff are never held.
 */
export function resolveCompWallGate({
  flagEnabled,
  boardUuid,
  snapshot,
  viewer,
  lightingDevice,
  offline,
}: CompWallGateInput): CompWallGate | null {
  if (!flagEnabled || offline || boardUuid === null || snapshot === null) {
    return null;
  }
  if (lightingDevice || viewer.kind === 'pending') {
    return null;
  }
  const { comp } = snapshot;
  const known = viewer.kind === 'known' ? viewer : null;
  const lockComp: BoardLockComp = {
    gymId: comp.gymUuid,
    boardId: comp.boardUuid,
    // The client has no staff rows; the viewer's own role stands in for theirs.
    staff: known?.role === 'judge' ? [{ userId: known.userId }] : [],
    categories: comp.categories,
  };
  const lockViewer: BoardLockViewer | null = known
    ? { userId: known.userId, hostGymIds: known.role === 'host' ? [comp.gymUuid] : [] }
    : null;
  if (!isBoardLockedForViewer(boardUuid, [lockComp], lockViewer)) {
    return null;
  }
  return { compUuid: comp.uuid, gymUuid: comp.gymUuid, boardUuid: comp.boardUuid };
}

/**
 * The states that would reach for this board from here: connect, put the climb
 * up, light it again with no link, relay it to a crewmate's link, or take a wall
 * with no lights. Every other state is left alone: this phone already lighting
 * the board (`lit`, `dark`, `release_wall`), another board's climb
 * (`move_to_board`, `switch_board`), or nothing to offer.
 */
const STATES_THE_COMP_HOLDS: ReadonlySet<WallControlState> = new Set<WallControlState>([
  'connect',
  'on_wall_unlinked',
  'put_on_wall',
  'crew',
  'take_wall',
]);

/** The wall button while a comp holds the board: no face, no swipe, no board sheet, an unlit bulb. */
export const COMP_WALL_CONTROL: WallControlModel = Object.freeze({
  ...EMPTY_WALL_CONTROL,
  state: 'comp',
  tapAction: 'open_comp',
  labelKey: 'compOnBoard',
  a11yValueKey: 'compBoardBusy',
  a11yHintKey: 'compHint',
  bulbValueKey: 'compBoardBusy',
});

/**
 * Applies the comp rule to the wall button's model (`resolveWallControl`, after
 * `withLayeredWallControl`). Returns `model` itself unless a comp holds the
 * board and the model would reach for it. A model where this phone holds the
 * board is never replaced, whatever its state, and neither is Set active, which
 * lights nothing.
 */
export function withCompWallControl(model: WallControlModel, gate: CompWallGate | null): WallControlModel {
  if (gate === null || model.holder === 'self' || !STATES_THE_COMP_HOLDS.has(model.state)) {
    return model;
  }
  if (model.labelKey === 'setActive') {
    return model;
  }
  return COMP_WALL_CONTROL;
}
