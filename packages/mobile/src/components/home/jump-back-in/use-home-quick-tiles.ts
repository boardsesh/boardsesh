import { useCallback, useEffect, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { useClimbLaterCount, useClimbLaterStatus } from '../../../hooks/use-climb-later-saves';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { track } from '../../../lib/analytics';
import { useIsAppBackgrounded } from '../../../lib/app-visibility';
import { useArchive } from '../../../lib/attempts/use-archive';
import { rememberedQuickTiles, rememberQuickTiles } from '../../../lib/home-quick-tiles-memory';
import { useLastPlaylist } from '../../../lib/playlists/last-playlist-memory';
import { profileLogbookHref } from '../../../lib/profile-summary/logbook-href';
import { useScopedRouter as useRouter } from '../../../lib/routing/scoped-navigation';
import { smartPlaylistHref } from '../../../lib/smart-playlists';
import { canCompareVideos } from '../../../lib/video-compare/can-compare';
import { useAuth } from '../../../providers/auth-provider';
import { openAllVideos } from '../../attempts/open-attempts';
import { useHeldByTouch } from '../home-touch';
import {
  EMPTY_GRID_MEMORY,
  knownQuickTiles,
  nextQuickTileGrid,
  QUICK_TILE_KEYS,
  type QuickTileKey,
  type QuickTileState,
} from './home-quick-tile-slots';

type TileTarget = 'lastPlaylist' | 'logbook' | 'climbLater' | 'atLevel' | 'yourVideos';

const tapped = (target: TileTarget) => track(SHARED_EVENTS.HomeSectionTapped, { section: 'jumpBackIn', target });

/**
 * The quick tiles' reads, places and taps. Everything comes from this phone, so no tile costs a request.
 *
 * The first is the playlist they opened last, kept whole when its screen opened. Whoever opened none yet has their
 * logbook there. Both are a long way in from the tab bar, and both are among what climbers go back to most.
 */
export function useHomeQuickTiles() {
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { userId, isLoading: userLoading } = useStoredUserId(isAuthenticated);
  const isFocused = useIsFocused();
  const isBackgrounded = useIsAppBackgrounded();

  const savedCount = useClimbLaterCount();
  const climbLaterStatus = useClimbLaterStatus();
  const archive = useArchive();

  let account: string | null = null;
  if (!authLoading && !userLoading) {
    account = isAuthenticated ? (userId ?? null) : 'signed-out';
  }
  let videosState: QuickTileState = archive ? 'tile' : 'none';
  if (!archive && isAuthenticated && canCompareVideos) {
    videosState = 'pending';
  }
  const [memory, setMemory] = useState(EMPTY_GRID_MEMORY);
  const states: Record<QuickTileKey, QuickTileState> = {
    // Never empty: a playlist, or the logbook.
    lastPlaylist: isAuthenticated && userId ? 'tile' : 'none',
    // Kept while the saves are still being read.
    climbLater: isAuthenticated && climbLaterStatus !== 'unsupported' ? 'tile' : 'none',
    atLevel: isAuthenticated ? 'tile' : 'none',
    yourVideos: videosState,
  };
  if (account === null) {
    // Whose tiles they are isn't known, so neither is which there are.
    QUICK_TILE_KEYS.forEach((key) => (states[key] = 'pending'));
  }
  const isClosingUp = QUICK_TILE_KEYS.some((key) => states[key] === 'none' && memory.slots[key]);
  const isTouched = useHeldByTouch(isClosingUp);
  const remembered = rememberedQuickTiles(account);
  // Coming back to the app is a new visit too, as it is for the crew rings.
  const focused = isFocused && !isBackgrounded;
  const grid = nextQuickTileGrid(memory, { account, focused, states, remembered, isTouched });
  if (grid !== memory) {
    setMemory(grid);
  }
  useEffect(() => {
    if (account !== null) {
      rememberQuickTiles(account, knownQuickTiles(states));
    }
  });

  const playlist = useLastPlaylist(account);
  const playlistUuid = playlist?.uuid;

  // With its anchor, as every other way Home opens a playlist.
  const onOpenPlaylist = useCallback(() => {
    if (playlistUuid) {
      tapped('lastPlaylist');
      const params = { playlist_uuid: playlistUuid };
      router.push({ pathname: '/(tabs)/discover/[playlist_uuid]', params }, { withAnchor: true });
    }
  }, [playlistUuid, router]);
  const onOpenLogbook = useCallback(() => {
    if (userId) {
      tapped('logbook');
      router.push(profileLogbookHref({ userId, source: 'home_tile' }));
    }
  }, [userId, router]);
  const onOpenClimbLater = useCallback(() => {
    tapped('climbLater');
    router.push(smartPlaylistHref('CLIMB_LATER', 'home'), { withAnchor: true });
  }, [router]);
  const onOpenAtLevel = useCallback(() => {
    tapped('atLevel');
    router.push(smartPlaylistHref('RECOMMENDED_AT_LEVEL', 'home'), { withAnchor: true });
  }, [router]);
  const onOpenVideos = useCallback(() => {
    if (archive?.current()) {
      tapped('yourVideos');
      openAllVideos(archive.owner);
    }
  }, [archive]);

  return {
    playlist,
    slots: grid.slots,
    climbLaterCount: climbLaterStatus === 'ready' ? savedCount : null,
    onOpenPlaylist,
    onOpenLogbook,
    onOpenClimbLater,
    onOpenAtLevel,
    onOpenVideos,
  };
}
