// PlaylistsProvider — mirrors web's
// `packages/web/app/components/climb-actions/playlists-batch-context.tsx`.
// Pure context wiring; the React Query data hook (analog of web's
// `useClimbActionsData`) is a follow-up. Today the provider accepts
// optional data + mutation props and defaults to empty/no-op so it can sit
// in the tree without consumers.

import { createContext, useContext, useCallback, useMemo, type ReactNode } from 'react';
import type { Playlist } from '@boardsesh/graphql/operations/playlists';
import type { PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';
import type { BoardName } from '@boardsesh/shared-schema';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../lib/analytics';
import { trackPlaylistMadePublic } from '../lib/analytics-playlist';

export type { Playlist } from '@boardsesh/graphql/operations/playlists';

export type PlaylistCreateBoard = {
  boardType: BoardName;
  layoutId: number;
};

type PlaylistsContextValue = {
  playlists: Playlist[];
  // Memoized `uuid → Playlist` lookup so per-row consumers (e.g. the climb-list
  // playlist chips) resolve a climb's memberships in O(membership) rather than
  // scanning the whole `playlists` array per row.
  playlistsById: Map<string, Playlist>;
  getPlaylistsForClimb: (climbUuid: string) => Set<string>;
  addToPlaylist: (playlistId: string, climbUuid: string, angle: number) => Promise<void>;
  removeFromPlaylist: (playlistId: string, climbUuid: string) => Promise<void>;
  createPlaylist: (
    name: string,
    description?: string,
    color?: string,
    icon?: string,
    board?: PlaylistCreateBoard,
    privacy?: PrivacyPublicationInput,
  ) => Promise<Playlist>;
  isLoading: boolean;
  isAuthenticated: boolean;
  refreshPlaylists: () => Promise<void>;
};

const PlaylistsContext = createContext<PlaylistsContextValue | undefined>(undefined);

const EMPTY_PLAYLISTS: Playlist[] = [];
const EMPTY_MEMBERSHIPS: Map<string, Set<string>> = new Map();
const EMPTY_SET = new Set<string>();

// Default mutation implementations throw with an actionable message so a
// screen that calls them before the data hook lands gets a fix-it diagnostic
// rather than a silent no-op or a vague crash. The error is surfaced
// twice — once as a console.error in __DEV__ (so it shows up in the Metro
// log even if the call site swallows the throw), once as the thrown Error
// itself.
const notWired = (method: string) => async (): Promise<never> => {
  const message = `[PlaylistsProvider] ${method}() called but PlaylistsProvider was mounted with default props. Wire a mobile equivalent of useClimbActionsData and pass its result in before invoking mutations.`;
  if (__DEV__) {
    console.error(message);
  }
  throw new Error(message);
};

// Built once at module scope rather than inline in the default parameters below:
// a default expression re-evaluates on every render, so inline `notWired(...)`
// calls handed the memoized callbacks a fresh identity each time and rebuilt the
// whole context value on every parent render (#4014).
const NOT_WIRED_ADD_TO_PLAYLIST = notWired('addToPlaylist');
const NOT_WIRED_REMOVE_FROM_PLAYLIST = notWired('removeFromPlaylist');
const NOT_WIRED_CREATE_PLAYLIST = notWired('createPlaylist');
const NOT_WIRED_REFRESH_PLAYLISTS = notWired('refreshPlaylists');

type PlaylistsProviderProps = {
  playlists?: Playlist[];
  playlistMemberships?: Map<string, Set<string>>;
  addToPlaylist?: (playlistId: string, climbUuid: string, angle: number) => Promise<void>;
  removeFromPlaylist?: (playlistId: string, climbUuid: string) => Promise<void>;
  createPlaylist?: (
    name: string,
    description?: string,
    color?: string,
    icon?: string,
    board?: PlaylistCreateBoard,
    privacy?: PrivacyPublicationInput,
  ) => Promise<Playlist>;
  isLoading?: boolean;
  isAuthenticated?: boolean;
  refreshPlaylists?: () => Promise<void>;
  children: ReactNode;
};

export function PlaylistsProvider({
  playlists = EMPTY_PLAYLISTS,
  playlistMemberships = EMPTY_MEMBERSHIPS,
  addToPlaylist = NOT_WIRED_ADD_TO_PLAYLIST,
  removeFromPlaylist = NOT_WIRED_REMOVE_FROM_PLAYLIST,
  createPlaylist = NOT_WIRED_CREATE_PLAYLIST,
  // Default `true` (not `false`) so a consumer reading `isLoading` to gate a
  // spinner doesn't mistake "data hook not wired yet" for "user has no
  // playlists". The combination of `playlists=[]` + `isLoading=true` is the
  // accurate state until a real data hook lands and overrides both. Pairs
  // with the `notWired()` mutation defaults — both signal "this is the
  // unwired baseline" rather than masquerading as real data.
  isLoading = true,
  isAuthenticated = false,
  refreshPlaylists = NOT_WIRED_REFRESH_PLAYLISTS,
  children,
}: PlaylistsProviderProps) {
  const getPlaylistsForClimb = useMemo(
    () => (climbUuid: string) => playlistMemberships.get(climbUuid) ?? EMPTY_SET,
    [playlistMemberships],
  );

  // Keyed by both uuid and id so a membership set sourced from either identifier
  // resolves — the backend keys playlists by `uuid`, but some call sites carry
  // `id`. Rebuilt only when the playlists array changes (5-min staleTime).
  const playlistsById = useMemo(() => {
    const byId = new Map<string, Playlist>();
    for (const playlist of playlists) {
      byId.set(playlist.uuid, playlist);
      byId.set(playlist.id, playlist);
    }
    return byId;
  }, [playlists]);

  const trackedCreatePlaylist = useCallback(
    async (
      name: string,
      description?: string,
      color?: string,
      icon?: string,
      board?: PlaylistCreateBoard,
      privacy?: PrivacyPublicationInput,
    ): Promise<Playlist> => {
      const created = await createPlaylist(name, description, color, icon, board, privacy);
      track(SHARED_EVENTS.CreatePlaylist, {
        playlistId: created.id,
        hasDescription: !!description,
        hasColor: !!color,
        hasIcon: !!icon,
      });
      // The server's answer, not the request: it is what climbers can see.
      if (created.isPublic) {
        trackPlaylistMadePublic('create', created.boardType);
      }
      return created;
    },
    [createPlaylist],
  );

  const trackedAddToPlaylist = useCallback(
    async (playlistId: string, climbUuid: string, angle: number): Promise<void> => {
      await addToPlaylist(playlistId, climbUuid, angle);
      track(SHARED_EVENTS.AddToPlaylist, {
        playlistId,
        climbUuid,
      });
    },
    [addToPlaylist],
  );

  const trackedRemoveFromPlaylist = useCallback(
    async (playlistId: string, climbUuid: string): Promise<void> => {
      await removeFromPlaylist(playlistId, climbUuid);
      track(SHARED_EVENTS.RemoveFromPlaylist, {
        playlistId,
        climbUuid,
      });
    },
    [removeFromPlaylist],
  );

  const value = useMemo<PlaylistsContextValue>(
    () => ({
      playlists,
      playlistsById,
      getPlaylistsForClimb,
      addToPlaylist: trackedAddToPlaylist,
      removeFromPlaylist: trackedRemoveFromPlaylist,
      createPlaylist: trackedCreatePlaylist,
      isLoading,
      isAuthenticated,
      refreshPlaylists,
    }),
    [
      playlists,
      playlistsById,
      getPlaylistsForClimb,
      trackedAddToPlaylist,
      trackedRemoveFromPlaylist,
      trackedCreatePlaylist,
      isLoading,
      isAuthenticated,
      refreshPlaylists,
    ],
  );

  return <PlaylistsContext.Provider value={value}>{children}</PlaylistsContext.Provider>;
}

export function usePlaylistsContext(): PlaylistsContextValue {
  const ctx = useContext(PlaylistsContext);
  if (!ctx) {
    throw new Error('usePlaylistsContext must be used within a PlaylistsProvider');
  }
  return ctx;
}

// Non-throwing variant for components that may render OUTSIDE the provider — e.g.
// the shared `ClimbListItemContent` (reused by queue/session/logbook rows) and
// its optional playlist chips. Returns `undefined` when no provider is mounted so
// those consumers can degrade to "no chips" instead of crashing.
export function usePlaylistsContextOptional(): PlaylistsContextValue | undefined {
  return useContext(PlaylistsContext);
}
