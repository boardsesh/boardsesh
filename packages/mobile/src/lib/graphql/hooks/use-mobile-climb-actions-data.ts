import { offlineWriteFetch } from '../../../offline/offline-write-transport';
// Mobile's data hook for FavoritesProvider + PlaylistsProvider — the analog of
// web's `useClimbActionsData`. Returns provider-shaped props the layout passes
// straight in.
//
// Playlist mutations bind to the user's currently *active* board via
// `useActiveBoard` (boardType + layoutId). Playlists genuinely belong to a
// board + layout, so this is correct — the moment the user switches boards
// from the boards tab the cache invalidates and subsequent mutations land
// against the new board.
//
// `toggleFavorite` is also wired against the active board today only because
// the current GraphQL schema requires `boardName` + `angle` on the input.
// Tracked in #2449 as a backend cleanup — favorites should be keyed by climb
// UUID alone. Once #2449 lands, drop those args from the mutation.
//
// No `favorites` Set is passed to the provider. `GET_FAVORITES` takes a
// `climbUuids` list, so there is no single query that returns "everything the
// user favourited"; the state arrives incrementally instead, from
// `useClimbListFavorites` (the visible climb list's UUIDs) and from every
// toggle. Both write into `favoritesStore` directly, and FavoritesProvider
// leaves the set alone while the prop is omitted.

import { useCallback, useRef } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { favoritesStore } from '@boardsesh/climb-actions';
import { favoriteToggleOrder, ownsFavoriteWrite } from './favorite-toggle-order';
import { TOGGLE_FAVORITE, type ToggleFavoriteMutationResponse } from '@boardsesh/graphql/operations/favorites';
import {
  GET_ALL_USER_PLAYLISTS,
  ADD_CLIMB_TO_PLAYLIST,
  REMOVE_CLIMB_FROM_PLAYLIST,
  CREATE_PLAYLIST,
  type Playlist,
  type GetAllUserPlaylistsQueryResponse,
  type AddClimbToPlaylistMutationResponse,
  type RemoveClimbFromPlaylistMutationResponse,
  type CreatePlaylistMutationResponse,
} from '@boardsesh/graphql/operations/playlists';
import { getHttpClient } from '../client';
import { offlineAwareRequest } from '../offline-request';
import { useAuth } from '../../../providers/auth-provider';
import { useOfflineDownloadsEnabled } from '../../../providers/feature-flags-provider';
import { useActiveBoard } from '../use-active-board';
import type { PlaylistCreateBoard } from '../../../providers/playlists-provider';
import type { PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';
import { getDatabaseHandle } from '../../../db';
import { addFavoriteLocal, removeFavoriteLocal } from '../../../hooks/use-offline-mutations';
import type { GraphQLFetch } from '@boardsesh/offline-sync';
import { drainMutationQueue } from '../../../offline/offline-sync-adapter';

const PLAYLISTS_QUERY_KEY = ['userPlaylists'] as const;

function graphqlFetchFromClient(): GraphQLFetch {
  return offlineWriteFetch;
}

function scheduleDrain(db: NonNullable<ReturnType<typeof getDatabaseHandle>>, queryClient: QueryClient) {
  void drainMutationQueue(db, queryClient, graphqlFetchFromClient()).catch((error: unknown) => {
    if (__DEV__) {
      console.warn('[MutationQueue] drain failed after local write:', error);
    }
  });
}

// The play-drawer's Add-to-Playlist sheet adds/removes by playlist uuid (the
// backend resolvers match playlists.uuid), so `playlistId` here is the uuid the
// detail screen keys its caches by: the climb list lives under
// ['playlistClimbs', uuid, ...] (use-playlist-climbs.ts) and the metadata/hero
// count under ['playlist', uuid] ([playlist_uuid].tsx). Invalidating those
// prefixes refreshes an open detail screen after a membership change.
function invalidatePlaylistDetail(queryClient: QueryClient, playlistUuid: string): void {
  void queryClient.invalidateQueries({ queryKey: ['playlistClimbs', playlistUuid] });
  void queryClient.invalidateQueries({ queryKey: ['playlist', playlistUuid] });
}

// Optimistically nudge the picker's count subtitle (sourced from the cached
// ['userPlaylists'] list) so it reflects the add/remove immediately rather than
// waiting out the 5-minute staleTime. Mirrors web's optimistic +1/-1. Match on
// uuid OR id so the bump lands regardless of which identifier the call site
// passed.
function bumpPlaylistClimbCount(queryClient: QueryClient, playlistUuid: string, delta: number): void {
  queryClient.setQueryData<Playlist[]>(PLAYLISTS_QUERY_KEY, (prev) =>
    prev?.map((playlist) =>
      playlist.uuid === playlistUuid || playlist.id === playlistUuid
        ? { ...playlist, climbCount: Math.max(0, playlist.climbCount + delta) }
        : playlist,
    ),
  );
}

type MobileClimbActionsData = {
  favoritesProviderProps: {
    toggleFavorite: (uuid: string) => Promise<boolean>;
    isLoading: boolean;
    isAuthenticated: boolean;
  };
  playlistsProviderProps: {
    playlists: Playlist[];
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
};

export function useMobileClimbActionsData(): MobileClimbActionsData {
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const offlineEnabled = useOfflineDownloadsEnabled();
  const { data: activeBoard } = useActiveBoard();
  const queryClient = useQueryClient();

  // === Playlists ===

  const { data: playlists = [] as Playlist[], isLoading: playlistsLoading } = useQuery({
    queryKey: PLAYLISTS_QUERY_KEY,
    queryFn: async (): Promise<Playlist[]> => {
      const response = await offlineAwareRequest<GetAllUserPlaylistsQueryResponse>(GET_ALL_USER_PLAYLISTS, {
        input: { pageSize: 200 },
      });
      return response.allUserPlaylists.playlists;
    },
    enabled: isAuthenticated && !isAuthLoading,
    staleTime: 5 * 60 * 1000,
  });

  // === Mutations ===

  // Bag of mutation deps in a single ref so the public callbacks below stay
  // referentially stable across renders (avoids cascading the entire provider
  // tree on every activeBoard refresh).
  const mutationDepsRef = useRef({
    activeBoard,
    queryClient,
    isAuthenticated,
    offlineEnabled,
  });
  mutationDepsRef.current = { activeBoard, queryClient, isAuthenticated, offlineEnabled };

  const toggleFavoriteMutation = useMutation({
    mutationFn: async (climbUuid: string): Promise<{ uuid: string; favorited: boolean }> => {
      const { activeBoard: board, queryClient: client, offlineEnabled: offline } = mutationDepsRef.current;
      if (!board) {
        throw new Error('Cannot toggle favorite: no active board selected.');
      }
      // The favorite key is (userId, boardName, climbUuid, angle) on the
      // backend today. Defaulting a missing angle to 0 would silently file
      // the favorite under the wrong climb variant — better to surface the
      // problem at the call site than write bad data. Stops being relevant
      // once #2449 lands and the key collapses to (userId, climbUuid).
      if (board.angle == null) {
        throw new Error('Cannot toggle favorite: active board has no angle.');
      }
      const input = { boardName: board.boardType, climbUuid, angle: board.angle };
      const currentlyFavorited = favoritesStore.getIsFavorited(climbUuid);
      const db = getDatabaseHandle();

      // Local-first only with the offline flag on; otherwise the plain
      // network toggle below — pre-offline behavior.
      if (offline && db) {
        if (currentlyFavorited) {
          await removeFavoriteLocal(db, input);
        } else {
          await addFavoriteLocal(db, input);
        }
        scheduleDrain(db, client);
        return { uuid: climbUuid, favorited: !currentlyFavorited };
      }

      const response = await getHttpClient().request<ToggleFavoriteMutationResponse>(TOGGLE_FAVORITE, {
        input,
      });
      return { uuid: climbUuid, favorited: response.toggleFavorite.favorited };
    },
    // Claim the climb before the request so this toggle can tell, when it
    // settles, whether a newer tap has taken over — the same ordering the
    // `useToggleFavorite` path uses. Both mutations write the same singleton
    // store, so they need the same rules.
    onMutate: (climbUuid: string) => ({
      token: favoriteToggleOrder.begin(climbUuid),
      contextEpoch: favoritesStore.getContextEpoch(),
    }),
    // Write server truth back into the store this mutation read
    // `currentlyFavorited` from, so a heart in the climb list reflects the
    // toggle without waiting for a refetch — unless a newer tap owns the climb
    // now, or the store was re-scoped to another board/angle/user in flight.
    onSuccess: ({ uuid, favorited }, _climbUuid, context) => {
      if (!context || !ownsFavoriteWrite(uuid, context)) {
        return;
      }
      favoritesStore.setIsFavorited(uuid, favorited);
    },
    onSettled: (_data, _error, climbUuid, context) => {
      if (context) {
        favoriteToggleOrder.settle(climbUuid, context.token);
      }
    },
  });

  const addPlaylistMutation = useMutation({
    mutationFn: async (vars: { playlistId: string; climbUuid: string; angle: number }) => {
      return getHttpClient().request<AddClimbToPlaylistMutationResponse>(ADD_CLIMB_TO_PLAYLIST, {
        input: { playlistId: vars.playlistId, climbUuid: vars.climbUuid, angle: vars.angle },
      });
    },
    // Gate the +1 on server truth. The picker decides "add vs remove" from a
    // membership cache that is empty or stale until its per-climb query lands,
    // so tapping a row for a climb the playlist already holds sends an add —
    // which the backend idempotently no-ops. Bumping unconditionally inflated
    // the cached count on every such tap (#4014). A pre-`wasAlreadyInPlaylist`
    // server (or a response that omits the field) yields undefined, which keeps
    // the old +1 behaviour.
    onSuccess: (response, vars) => {
      invalidatePlaylistDetail(mutationDepsRef.current.queryClient, vars.playlistId);
      if (response.addClimbToPlaylist.wasAlreadyInPlaylist !== true) {
        bumpPlaylistClimbCount(mutationDepsRef.current.queryClient, vars.playlistId, 1);
      }
    },
  });

  const removePlaylistMutation = useMutation({
    mutationFn: async (vars: { playlistId: string; climbUuid: string }) => {
      return getHttpClient().request<RemoveClimbFromPlaylistMutationResponse>(REMOVE_CLIMB_FROM_PLAYLIST, {
        input: { playlistId: vars.playlistId, climbUuid: vars.climbUuid },
      });
    },
    // Mirror of the add gating: the resolver now returns false when nothing was
    // deleted (the climb wasn't in the playlist), so a no-op remove no longer
    // decrements the cached count.
    onSuccess: (response, vars) => {
      invalidatePlaylistDetail(mutationDepsRef.current.queryClient, vars.playlistId);
      if (response.removeClimbFromPlaylist === true) {
        bumpPlaylistClimbCount(mutationDepsRef.current.queryClient, vars.playlistId, -1);
      }
    },
  });

  const createPlaylistMutation = useMutation({
    mutationFn: async (vars: {
      name: string;
      description?: string;
      color?: string;
      icon?: string;
      board?: PlaylistCreateBoard;
      privacy?: PrivacyPublicationInput;
    }) => {
      const board = vars.board ?? mutationDepsRef.current.activeBoard;
      if (!board) {
        throw new Error('Cannot create playlist: no active board selected.');
      }
      // CreatePlaylistInput types layoutId as Int! — sending undefined would
      // round-trip a 400 from the server. Throw locally so the call site sees
      // the actual constraint rather than a generic GraphQL error.
      if (board.layoutId == null) {
        throw new Error('Cannot create playlist: active board has no layoutId.');
      }
      const response = await getHttpClient().request<CreatePlaylistMutationResponse>(CREATE_PLAYLIST, {
        input: {
          boardType: board.boardType,
          layoutId: board.layoutId,
          name: vars.name,
          description: vars.description,
          color: vars.color,
          icon: vars.icon,
          // Omitted, the server stores the playlist as private (older builds).
          ...(vars.privacy ? { privacy: vars.privacy } : {}),
        },
      });
      return response.createPlaylist;
    },
  });

  // Keep mutateAsync refs so the callbacks below are stable. useMutation
  // returns a new wrapper object each render even when mutateAsync is
  // identity-stable; reading through a ref avoids cascading the provider.
  const toggleFavMutateRef = useRef(toggleFavoriteMutation.mutateAsync);
  toggleFavMutateRef.current = toggleFavoriteMutation.mutateAsync;
  const addPlaylistMutateRef = useRef(addPlaylistMutation.mutateAsync);
  addPlaylistMutateRef.current = addPlaylistMutation.mutateAsync;
  const removePlaylistMutateRef = useRef(removePlaylistMutation.mutateAsync);
  removePlaylistMutateRef.current = removePlaylistMutation.mutateAsync;
  const createPlaylistMutateRef = useRef(createPlaylistMutation.mutateAsync);
  createPlaylistMutateRef.current = createPlaylistMutation.mutateAsync;

  const toggleFavorite = useCallback(async (climbUuid: string): Promise<boolean> => {
    if (!mutationDepsRef.current.isAuthenticated) {
      return false;
    }
    const result = await toggleFavMutateRef.current(climbUuid);
    return result.favorited;
  }, []);

  const addToPlaylist = useCallback(async (playlistId: string, climbUuid: string, angle: number) => {
    await addPlaylistMutateRef.current({ playlistId, climbUuid, angle });
  }, []);

  const removeFromPlaylist = useCallback(async (playlistId: string, climbUuid: string) => {
    await removePlaylistMutateRef.current({ playlistId, climbUuid });
  }, []);

  const createPlaylist = useCallback(
    async (
      name: string,
      description?: string,
      color?: string,
      icon?: string,
      board?: PlaylistCreateBoard,
      privacy?: PrivacyPublicationInput,
    ): Promise<Playlist> => {
      const created = await createPlaylistMutateRef.current({ name, description, color, icon, board, privacy });
      const { queryClient: client } = mutationDepsRef.current;
      // The picker query can still be in flight when a user creates from the
      // sheet. Cancel it after create succeeds but before the optimistic prepend
      // so a failed create does not disturb the only in-flight picker load, while
      // an older page response still cannot overwrite the created playlist.
      await client.cancelQueries({ queryKey: PLAYLISTS_QUERY_KEY });
      // Optimistically prepend to the cached list so the picker shows the new
      // playlist immediately, without waiting for a refetch round-trip.
      client.setQueryData<Playlist[]>(PLAYLISTS_QUERY_KEY, (prev) => {
        const withoutCreated =
          prev?.filter((playlist) => playlist.uuid !== created.uuid && playlist.id !== created.id) ?? [];
        return [created, ...withoutCreated];
      });
      return created;
    },
    [],
  );

  const refreshPlaylists = useCallback(async () => {
    const { queryClient: client } = mutationDepsRef.current;
    await client.invalidateQueries({ queryKey: PLAYLISTS_QUERY_KEY });
  }, []);

  return {
    favoritesProviderProps: {
      // `favorites` is deliberately omitted — see the module note. Passing a
      // fresh empty Set here re-ran the provider's layout effect on every
      // render and bulk-replaced the store with nothing, wiping the hearts the
      // climb list had just fetched.
      toggleFavorite,
      isLoading: isAuthLoading,
      isAuthenticated,
    },
    // `playlistMemberships` is deliberately not passed: PlaylistsProvider's prop
    // is optional and falls back to a module-level empty Map, which keeps its
    // `getPlaylistsForClimb` memo (and the context value hanging off it)
    // referentially stable. Handing it a fresh Map per render busted both memos
    // and re-rendered every consumer on every parent render (#4014). Real
    // per-climb memberships come from `playlistMembershipStore` plus
    // InlinePlaylistPicker's `playlistsForClimb` query, not from this hook.
    playlistsProviderProps: {
      playlists,
      addToPlaylist,
      removeFromPlaylist,
      createPlaylist,
      isLoading: playlistsLoading,
      isAuthenticated,
      refreshPlaylists,
    },
  };
}
