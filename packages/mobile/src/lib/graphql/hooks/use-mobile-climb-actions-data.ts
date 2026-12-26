// Mobile's data hook for PlaylistsProvider — the analog of web's
// `useClimbActionsData`. Returns provider-shaped props the layout passes
// straight in.
//
// Playlist mutations bind to the user's currently *active* board via
// `useActiveBoard` (boardType + layoutId). Playlists genuinely belong to a
// board + layout, so this is correct — the moment the user switches boards
// from the boards tab the cache invalidates and subsequent mutations land
// against the new board.

import { useCallback, useRef } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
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
import { useActiveBoard } from '../use-active-board';
import type { PlaylistCreateBoard } from '../../../providers/playlists-provider';
import type { PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';

const PLAYLISTS_QUERY_KEY = ['userPlaylists'] as const;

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
  const mutationDepsRef = useRef({ activeBoard, queryClient });
  mutationDepsRef.current = { activeBoard, queryClient };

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
  const addPlaylistMutateRef = useRef(addPlaylistMutation.mutateAsync);
  addPlaylistMutateRef.current = addPlaylistMutation.mutateAsync;
  const removePlaylistMutateRef = useRef(removePlaylistMutation.mutateAsync);
  removePlaylistMutateRef.current = removePlaylistMutation.mutateAsync;
  const createPlaylistMutateRef = useRef(createPlaylistMutation.mutateAsync);
  createPlaylistMutateRef.current = createPlaylistMutation.mutateAsync;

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
