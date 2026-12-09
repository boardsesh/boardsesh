import { useCallback, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import type { BoardName } from '@boardsesh/shared-schema';
import { tryGetBackgroundPathsSync } from '../background-image-cache';
import { parseSetIds } from '../board-presence/parse-set-ids';
import { subscribeToSprayWalls } from '../spray/spray-wall-registry';

/**
 * Whether a playlist cover may draw a climb on this board right now.
 *
 * Always for a catalogue board: its art is bundled. A spray wall only when the
 * phone already has it: the wall registered and its photo on disk. A cover is
 * art somebody scrolls past, not a reason to fetch a climber's wall, so it
 * never asks for one; the colour cover stands in until the wall's own screen,
 * a climb list or the climber's own sync has brought it in.
 *
 * Never a spray wall in the browser: there the "path" is the photo's signed
 * URL, so drawing the cover would download the photo.
 */
export function coverBoardReady(boardName: BoardName, layoutId: number, sizeId: number, setIds: string): boolean {
  if (boardName !== 'spray') {
    return true;
  }
  if (Platform.OS === 'web') {
    return false;
  }
  const lookup = tryGetBackgroundPathsSync({ boardName, layoutId, sizeId, setIds: parseSetIds(setIds) });
  return lookup !== null && lookup.missingCount === 0 && lookup.paths.length > 0;
}

function subscribeToNothing(): () => void {
  return () => {};
}

/**
 * `coverBoardReady`, re-read when a spray wall registers, resets or goes away.
 * A catalogue board subscribes to nothing. Missing fields read as not ready.
 */
export function useCoverBoardReady(
  boardName: BoardName | null | undefined,
  layoutId: number | null | undefined,
  sizeId: number | null | undefined,
  setIds: string | null | undefined,
): boolean {
  const getSnapshot = useCallback(
    () =>
      boardName != null &&
      layoutId != null &&
      sizeId != null &&
      setIds != null &&
      coverBoardReady(boardName, layoutId, sizeId, setIds),
    [boardName, layoutId, sizeId, setIds],
  );
  return useSyncExternalStore(boardName === 'spray' ? subscribeToSprayWalls : subscribeToNothing, getSnapshot);
}

type CoverBoard = { boardName: BoardName; layoutId: number; sizeId: number; setIds: string };

/**
 * `coverBoardReady` for several renders at once (the hero's three), as one
 * string of `1`s and `0`s in their order, so the hook's snapshot is a primitive
 * and the caller re-renders only when an answer changes. Subscribes to the spray
 * registry only when one of them is a spray wall.
 */
export function useCoverBoardsReady(boards: readonly CoverBoard[]): string {
  const hasSpray = boards.some((board) => board.boardName === 'spray');
  const getSnapshot = useCallback(
    () =>
      boards
        .map((board) => (coverBoardReady(board.boardName, board.layoutId, board.sizeId, board.setIds) ? '1' : '0'))
        .join(''),
    [boards],
  );
  return useSyncExternalStore(hasSpray ? subscribeToSprayWalls : subscribeToNothing, getSnapshot);
}
