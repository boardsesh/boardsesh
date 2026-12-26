import type { QueryClient } from '@tanstack/react-query';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import {
  removeClimbFromSmartList,
  removeClimbsFromSmartList,
  restoreClimbToSmartList,
  smartListKeyPrefix,
} from '@boardsesh/playlists-react';

type SavesByClimb = ReadonlyMap<string, ClimbLaterSave>;

/** The uuid the list shows a save under: the climb the server serves for a duplicate. */
const listedUuid = ({ climbUuid, canonicalUuid }: ClimbLaterSave) => canonicalUuid ?? climbUuid;

const readSaves = (): SavesByClimb =>
  new Map(climbLaterStore.getSaves().map((save) => [`${save.boardType}:${listedUuid(save)}`, save]));

/**
 * Keeps the cached pages of the Climb later list in step with the store, with no
 * request: a row goes the moment its climb is taken off, and comes back with an
 * Undo or a removal that failed. The store hears of those first, with no signal
 * too. A climb the pages never held needs a read. A send changes no page: the row
 * reads its mark from the store.
 */
export function keepClimbLaterListInStep(queryClient: QueryClient): () => void {
  let known: SavesByClimb | null = climbLaterStore.getStatus() === 'ready' ? readSaves() : null;
  return climbLaterStore.subscribe(() => {
    if (climbLaterStore.getStatus() !== 'ready') {
      known = null;
      return;
    }
    const saved = readSaves();
    const before = known;
    known = saved;
    // The first answer for this account. The list reads itself, and may be ahead.
    if (before === null) {
      return;
    }
    const gone = [...before].flatMap(([key, save]) => (saved.has(key) ? [] : [listedUuid(save)]));
    if (gone.length === 1) {
      removeClimbFromSmartList(queryClient, 'CLIMB_LATER', gone[0]);
    } else if (gone.length > 1) {
      // Another phone's removals, or its clear. Nothing here can undo those.
      removeClimbsFromSmartList(queryClient, 'CLIMB_LATER', new Set(gone));
    }
    let needsRead = false;
    for (const [key, save] of saved) {
      if (!before.has(key) && !restoreClimbToSmartList(queryClient, 'CLIMB_LATER', listedUuid(save))) {
        needsRead = true;
      }
    }
    if (needsRead) {
      void queryClient.invalidateQueries({ queryKey: smartListKeyPrefix('CLIMB_LATER') });
    }
  });
}
