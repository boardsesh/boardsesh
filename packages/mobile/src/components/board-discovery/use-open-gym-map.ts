// The picker's way to the gym map: Near you's Map, "Location is off" and
// "Nothing within 20 km". Where the full-screen map is on (`useGymFinderV2`:
// the `gym-finder-v2` flag, iOS only for now) it is `/gym-map`, a root cover
// over the picker that leaves the sheet intact under it (#8961, pick B1);
// elsewhere, the picker's own in-sheet copy. Either way it carries this
// picker's return and source, so a board picked there binds like one picked
// here, and `from=picker` says this picker already counted the opening. The
// flag is read at the tap, so a late-resolving flag never strands the picker
// on the old map.

import { useCallback } from 'react';
import type { useRouter } from 'expo-router';
import type { BoardReturnTo } from '../../lib/boards/board-return-to';
import { useGymFinderV2 } from '../../lib/gym-map/use-gym-finder-v2';
import { addBoardRoute } from './add-board-route';

export function useOpenGymMap(
  router: ReturnType<typeof useRouter>,
  boardReturnTo: BoardReturnTo,
  source: string | undefined,
): () => void {
  const fullScreenMap = useGymFinderV2();
  return useCallback(() => {
    router.push(addBoardRoute('gym_map', { returnTo: boardReturnTo, source, fromPicker: true, fullScreenMap }));
  }, [router, boardReturnTo, source, fullScreenMap]);
}
