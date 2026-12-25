import { useMemo, useState } from 'react';
import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import { useClimbLaterCount, useClimbLaterStatus } from '../../hooks/use-climb-later-saves';
import {
  buildQuickGridTiles,
  PERSONAL_SMART_PLAYLIST_TYPES,
  type QuickGridPlaylist,
  type QuickGridSmartList,
  type QuickGridTile,
} from './discover-hub-model';

type UseQuickGridArgs<Playlist extends QuickGridPlaylist> = {
  /** The grid is on this screen and somebody is signed in. */
  enabled: boolean;
  saved: readonly Playlist[];
  own: readonly Playlist[];
  /** Undefined until the server answers. */
  smartCounts: readonly QuickGridSmartList[] | undefined;
  myDraftCount: number;
};

/** The Discover quick grid's tiles, and how many climbs each smart list holds. */
export function useQuickGrid<Playlist extends QuickGridPlaylist>({
  enabled,
  saved,
  own,
  smartCounts,
  myDraftCount,
}: UseQuickGridArgs<Playlist>): {
  gridTiles: QuickGridTile<Playlist>[];
  smartCountsByType: ReadonlyMap<SmartPlaylistType, number>;
} {
  // From the phone's own list, not the server's counts: those never name it, and
  // a climb just saved shows its tile with no signal.
  const climbLaterCount = useClimbLaterCount();
  const climbLaterIsKnown = useClimbLaterStatus() === 'ready';
  // The empty lists were drawn before this phone knew its saves. The empty tile
  // stays out of them from then on: coming in first, it would push the last one
  // off the grid. A save brings the tile, and lifts this.
  const [isTooLate, setIsTooLate] = useState(false);
  const isTooLateNow = enabled && smartCounts != null && climbLaterCount === 0 && (isTooLate || !climbLaterIsKnown);
  if (isTooLateNow !== isTooLate) {
    setIsTooLate(isTooLateNow);
  }
  // Known to be empty, so not signed out, loading or on a server without it.
  const climbLaterIsEmpty = climbLaterIsKnown && climbLaterCount === 0 && !isTooLateNow;

  // My climbs holds drafts too (its Drafts side), so a climber with only drafts
  // still gets its tile.
  const smartCountsByType = useMemo(
    () =>
      new Map(
        (smartCounts ?? []).map(({ type, count }) => [type, count + (type === 'CREATED_CLIMBS' ? myDraftCount : 0)]),
      ),
    [smartCounts, myDraftCount],
  );

  const gridTiles = useMemo(
    () =>
      enabled
        ? buildQuickGridTiles<Playlist>({
            climbLaterCount,
            saved,
            own,
            // Until the counts land, no smart list: a tile that later says "0 climbs"
            // would shuffle the grid.
            smart:
              smartCounts == null
                ? []
                : [
                    ...(climbLaterIsEmpty ? [{ type: 'CLIMB_LATER' as const, count: 0 }] : []),
                    ...PERSONAL_SMART_PLAYLIST_TYPES.map((type) => ({ type, count: smartCountsByType.get(type) ?? 0 })),
                  ],
          })
        : [],
    [enabled, climbLaterCount, climbLaterIsEmpty, saved, own, smartCounts, smartCountsByType],
  );
  return { gridTiles, smartCountsByType };
}
