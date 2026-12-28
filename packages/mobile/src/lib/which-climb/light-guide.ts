import { boardLighting } from '@boardsesh/active-holds';
import type { BoardName } from '@boardsesh/shared-schema';

export const TENSION_ORIGINAL_LAYOUT_ID = 9;

/** Point lights are not necessarily at the bolt position. Line the grid up on the light itself. */
export function lightGuide({ boardName, layoutId }: { boardName: BoardName; layoutId: number }) {
  if (boardName === 'tension') {
    return layoutId === TENSION_ORIGINAL_LAYOUT_ID ? 'below' : 'inset';
  }
  if (boardName === 'moonboard') {
    return 'below';
  }
  return boardLighting(boardName) === 'point' ? 'led' : 'centre';
}
