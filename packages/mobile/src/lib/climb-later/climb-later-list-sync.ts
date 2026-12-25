import type { QueryClient } from '@tanstack/react-query';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import { removeClimbFromSmartList, restoreClimbToSmartList, smartListKeyPrefix } from '@boardsesh/playlists-react';

type OpenSaves = ReadonlyMap<string, ClimbLaterSave>;

/** The uuid the list shows a save under: the climb the server serves for a duplicate. */
const listedUuid = ({ climbUuid, canonicalUuid }: ClimbLaterSave) => canonicalUuid ?? climbUuid;

const readOpenSaves = (): OpenSaves =>
  new Map(climbLaterStore.getSaves().map((save) => [`${save.boardType}:${listedUuid(save)}`, save]));

/**
 * Keeps the cached pages of the Climb later list in step with the store, with no
 * request: a row goes the moment its climb is taken off or sent, and comes back
 * with an Undo, a removal that failed, or a deleted send. The store hears of all
 * of those first, with no signal too, so this is the only place that edits the
 * pages. A climb the pages never held needs a read.
 */
export function keepClimbLaterListInStep(queryClient: QueryClient): () => void {
  let known: OpenSaves | null = climbLaterStore.getStatus() === 'ready' ? readOpenSaves() : null;
  return climbLaterStore.subscribe(() => {
    if (climbLaterStore.getStatus() !== 'ready') {
      known = null;
      return;
    }
    const open = readOpenSaves();
    const before = known;
    known = open;
    // The first answer for this account. The list reads itself, and may be ahead.
    if (before === null) {
      return;
    }
    for (const [key, save] of before) {
      if (!open.has(key)) {
        removeClimbFromSmartList(queryClient, 'CLIMB_LATER', listedUuid(save));
      }
    }
    let needsRead = false;
    for (const [key, save] of open) {
      if (!before.has(key) && !restoreClimbToSmartList(queryClient, 'CLIMB_LATER', listedUuid(save))) {
        needsRead = true;
      }
    }
    if (needsRead) {
      void queryClient.invalidateQueries({ queryKey: smartListKeyPrefix('CLIMB_LATER') });
    }
  });
}
