// The gym picks editor's rules, kept pure so they are a table in the tests:
// how a row moves, what a removal or an add leaves behind, which lists the
// add sheet marks as picked, and what a failed save says.
//
// Every edit returns the whole ordered list, because `setGymPicks` replaces
// the gym's picks with exactly what it is sent (docs/product/gym-picks.md).

import type { GymPickEditorBoard, GymPickForEditor, GymPickOptionForEditor } from '@boardsesh/graphql/operations';

/** The backend's abuse guard (`GYM_PICKS_MAX`): a save past it answers `GYM_PICKS_LIMIT`. */
export const GYM_PICKS_MAX = 50;

/** What identifies a pick: the same list on two boards is two picks. */
export type GymPickIdentity = {
  board: { uuid: string };
  playlist: { uuid: string };
};

export type MoveDirection = 'up' | 'down';

export function gymPickKey(boardUuid: string, playlistUuid: string): string {
  return `${boardUuid}:${playlistUuid}`;
}

export function keyOfPick(pick: GymPickIdentity): string {
  return gymPickKey(pick.board.uuid, pick.playlist.uuid);
}

/** `position` counts from 0 in list order, as the server answers it. */
function renumber<Pick extends GymPickIdentity & { position: number }>(picks: readonly Pick[]): Pick[] {
  return picks.map((pick, position) => (pick.position === position ? pick : { ...pick, position }));
}

/**
 * The list with the row at `index` swapped one place up or down. Null when it
 * can't move that way (first row up, last row down, an index off the list), so
 * the caller sends nothing.
 */
export function movePick<Pick extends GymPickIdentity & { position: number }>(
  picks: readonly Pick[],
  index: number,
  direction: MoveDirection,
): Pick[] | null {
  const target = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || index >= picks.length || target < 0 || target >= picks.length) {
    return null;
  }
  const reordered = [...picks];
  [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
  return renumber(reordered);
}

/** The list without the row at `index`; null for an index off the list. */
export function removePick<Pick extends GymPickIdentity & { position: number }>(
  picks: readonly Pick[],
  index: number,
): Pick[] | null {
  if (index < 0 || index >= picks.length) {
    return null;
  }
  return renumber(picks.filter((_, pickIndex) => pickIndex !== index));
}

/**
 * The list with `pick` at the end. Null when the gym already has that list on
 * that board (the server refuses a duplicate) or is at the cap.
 */
export function appendPick<Pick extends GymPickIdentity & { position: number }>(
  picks: readonly Pick[],
  pick: Pick,
): Pick[] | null {
  if (picks.length >= GYM_PICKS_MAX) {
    return null;
  }
  const key = keyOfPick(pick);
  if (picks.some((existing) => keyOfPick(existing) === key)) {
    return null;
  }
  return renumber([...picks, pick]);
}

/** Every list already picked, keyed by board and list, for the add sheet's "✓ Picked". */
export function pickedKeys(picks: readonly GymPickIdentity[]): ReadonlySet<string> {
  return new Set(picks.map(keyOfPick));
}

export function isPicked(picked: ReadonlySet<string>, boardUuid: string, playlistUuid: string): boolean {
  return picked.has(gymPickKey(boardUuid, playlistUuid));
}

/** The save's input: the whole ordered list, board and list per row. */
export function toSetGymPicksInput(
  picks: readonly GymPickIdentity[],
): Array<{ boardUuid: string; playlistUuid: string }> {
  return picks.map((pick) => ({ boardUuid: pick.board.uuid, playlistUuid: pick.playlist.uuid }));
}

/**
 * The row an added list shows until the save answers. It was just checked by
 * `gymPickOptions`, so it fits and is public; the server's answer replaces it.
 */
export function pickFromOption(
  option: GymPickOptionForEditor,
  board: GymPickEditorBoard,
  position: number,
): GymPickForEditor {
  return {
    position,
    fitCount: option.fitCount,
    angle: option.angle,
    isVisibleToClimbers: true,
    shownToViewer: true,
    board,
    playlist: option.playlist,
  };
}

/**
 * How much of a list lights on the board, when it is not all of it ("9 of 12
 * light on this board"). Null when it all fits or the count is unknown.
 */
export function partialFit(fitCount: number | null, climbCount: number): { fit: number; total: number } | null {
  if (fitCount === null || fitCount >= climbCount) {
    return null;
  }
  return { fit: fitCount, total: climbCount };
}

/** What a failed save or options read says, as a key under `mobile.gymPicksEditor.errors`. */
export type GymPicksErrorKind = 'limit' | 'closed' | 'rateLimited' | 'notPublic' | 'doesNotFit' | 'generic';

/**
 * The plain-copy case for a server error code. A code, never the message: the
 * server's prose is English and not a contract. `rateLimited` comes from
 * `readGraphqlRateLimit`, which looks past the first error.
 */
export function gymPicksErrorKind(code: string | null, rateLimited: boolean): GymPicksErrorKind {
  if (rateLimited || code === 'RATE_LIMITED') {
    return 'rateLimited';
  }
  switch (code) {
    case 'GYM_PICKS_LIMIT':
      return 'limit';
    case 'GYM_PICKS_CLOSED':
      return 'closed';
    case 'PLAYLIST_NOT_PUBLIC':
      return 'notPublic';
    case 'PLAYLIST_DOES_NOT_FIT':
      return 'doesNotFit';
    default:
      return 'generic';
  }
}
