import { useCallback } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import type { BoardConfig } from './play-drawer-types';

/** Pin the sticker and caption together across queue changes and the dismiss animation. */
export function useBetaVideoComposer(
  displayedClimb: Climb | null | undefined,
  displayedBoard: BoardConfig,
  previewMirror: boolean | undefined,
) {
  const { data, visible, open, close } = useDeferredSheetData<{ climb: Climb; boardConfig: BoardConfig }>();

  // An external menu (e.g. Queue) can target a different occurrence of the
  // same climb. Only the player's own actions should inherit its preview flip.
  const openPinned = useCallback((climb: Climb, boardConfig: BoardConfig) => open({ climb, boardConfig }), [open]);
  const openFromPlayer = useCallback(
    (climb: Climb, board: BoardConfig) => {
      const flipped = previewMirror !== undefined && climb.uuid === displayedClimb?.uuid;
      openPinned(flipped ? { ...climb, mirrored: previewMirror } : climb, board);
    },
    [displayedClimb?.uuid, previewMirror, openPinned],
  );
  const openDisplayed = useCallback(() => {
    if (displayedClimb) {
      openFromPlayer(displayedClimb, displayedBoard);
    }
  }, [displayedClimb, displayedBoard, openFromPlayer]);

  return { target: data, visible, openPinned, openFromPlayer, openDisplayed, close };
}
