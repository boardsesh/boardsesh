import { useIsBoardConfigVisible } from '../../../hooks/use-board-visibility';
import { offlineWriteFetch } from '../../../offline/offline-write-transport';
import { useQuery, useMutation, useQueryClient, keepPreviousData, onlineManager } from '@tanstack/react-query';
import type {
  BoardName,
  UserBoard,
  ClimbSearchInput,
  Grade,
  MyBoardsInput,
  SearchBoardsInput,
  PopularBoardConfigsInput,
  CreateBoardInput,
  UpdateBoardInput,
  SetterStatsInput,
  PublicUserProfile,
  UpdateProfileInput,
  SessionHealthExport,
  UpdateGymInput,
  GrantGymWriteAccessInput,
  RevokeGymWriteAccessInput,
  RequestGymClaimInput,
  UpsertHoldOutlineOverrideInput,
  DeleteHoldOutlineOverrideInput,
} from '@boardsesh/shared-schema';
import {
  CLIMB_STATS_HISTORY,
  type ClimbStatsHistoryResponse,
  BOARDSESH_GRADE,
  type BoardseshGradeResponse,
  BOARDSESH_GRADES_FOR_ANGLES,
  type BoardseshGradesForAnglesResponse,
  UPDATE_SESSION,
  type UpdateSessionVariables,
  type UpdateSessionResponse,
} from '@boardsesh/graphql/operations';
import { retireGymReportingReceiptsForGym } from '@boardsesh/graphql';
import { GET_FAVORITES, type FavoritesQueryResponse } from '@boardsesh/graphql/operations/favorites';
import { getGradesForBoard, toBoardName } from '@boardsesh/board-config';
import { useBoardAdapter } from '@boardsesh/board-react';
import { getSprayWall } from '../../spray/spray-wall-registry';
import {
  myBoardsQueryKey,
  GYM_BOARDS_QUERY_KEY,
  CLIMB_QUERY_KEY,
  SEARCH_CLIMBS_QUERY_KEY,
  INFINITE_SEARCH_CLIMBS_QUERY_KEY,
  SEARCH_CLIMBS_COUNT_QUERY_KEY,
  sessionSummaryQueryKey,
} from '../query-keys';
import { getDatabaseHandle } from '../../../db';
import { offlineAwareRequest } from '../offline-request';
import { searchClimbsCountQueryKey } from './search-climbs-count-query';
import { useOfflineDownloadsEnabled } from '../../../providers/feature-flags-provider';
import { favoritesStore } from '@boardsesh/climb-actions';
import { FavoriteToggleOrder, favoriteToggleOrder, ownsFavoriteWrite } from './favorite-toggle-order';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../analytics';
import { addFavoriteLocal, removeFavoriteLocal } from '../../../hooks/use-offline-mutations';
import type { GraphQLFetch } from '@boardsesh/offline-sync';
import {
  LIKED_LIST_QUERY_KEY_PREFIX,
  SMART_PLAYLIST_COUNTS_QUERY_KEY,
  removeClimbFromLikedList,
  restoreClimbToLikedList,
} from '@boardsesh/playlists-react';
import { drainMutationQueue } from '../../../offline/offline-sync-adapter';
import {
  SEARCH_GYMS,
  GET_GYM,
  GET_GYM_DELETE_STATE,
  DELETE_GYM,
  type GetGymDeleteStateQueryResponse,
  type DeleteGymMutationResponse,
  GET_MY_GYMS,
  UPDATE_GYM,
  GET_GYM_MEMBERS,
  GRANT_GYM_WRITE_ACCESS,
  REVOKE_GYM_WRITE_ACCESS,
  REQUEST_GYM_CLAIM,
  LINK_BOARD_TO_GYM,
  DETACH_BOARD_FROM_GYM,
  type SearchGymsQueryResponse,
  type GetGymQueryResponse,
  type GetMyGymsQueryResponse,
  type UpdateGymMutationResponse,
  type LinkBoardToGymMutationResponse,
  type DetachBoardFromGymMutationResponse,
  type GetGymMembersQueryResponse,
  type GrantGymWriteAccessMutationResponse,
  type RevokeGymWriteAccessMutationResponse,
  type RequestGymClaimMutationResponse,
} from '@boardsesh/graphql/operations/gyms';
import {
  UPDATE_BOARD,
  DELETE_BOARD,
  FOLLOW_BOARD,
  UNFOLLOW_BOARD,
  PIN_BOARD,
  UNPIN_BOARD,
  RECORD_BOARD_OPENED,
  GET_BOARD_BY_SLUG,
  type UpdateBoardMutationResponse,
  type DeleteBoardMutationResponse,
  type FollowBoardMutationResponse,
  type UnfollowBoardMutationResponse,
  type PinBoardMutationResponse,
  type UnpinBoardMutationResponse,
  type RecordBoardOpenedMutationResponse,
  type GetBoardBySlugQueryResponse,
} from '@boardsesh/graphql/operations/boards';
import { UPDATE_SPRAY_WALL } from '@boardsesh/graphql/operations/spray-walls';
import type { SprayWall, UpdateSprayWallInput } from '@boardsesh/graphql/generated/graphql';
import { getHttpClient } from '../client';
import { invalidateSprayWallRenderData } from '../../spray/spray-wall-loader';
import { requestSearchBoards, shouldRetryBoardSearch, boardSearchRetryDelay } from '../search-boards-request';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { withHoldOutlineOverride, withoutHoldOutlineOverride } from './hold-outline-cache';
import { useGradeSourceSearchInput } from './search-grade-source';
import type { AdvertisedBoardTypes } from '../../ble/advertised-board-type';
import { fetchBoardsForObservedSerials } from '../../ble/observed-board-matches';
import {
  GET_PROFILE,
  UPDATE_PROFILE,
  GET_MY_BOARDS,
  GET_BOARD,
  GET_BOARDS_BY_SERIAL_NUMBERS,
  GET_POPULAR_BOARD_CONFIGS,
  CREATE_BOARD,
  GET_GRADES,
  GET_ANGLES,
  GET_SETTER_STATS,
  SEARCH_CLIMBS,
  SEARCH_CLIMBS_COUNT,
  GET_CLIMB,
  GET_SPRAY_CLIMB,
  type SearchClimbsQueryResponse,
  type SearchClimbsCountQueryResponse,
  type GetClimbQueryResponse,
  GET_SESSION_SUMMARY,
  GET_SESSION_HEALTH_EXPORT,
  END_SESSION,
  TOGGLE_FAVORITE,
  type GetProfileQueryResponse,
  type UpdateProfileMutationResponse,
  type GetMyBoardsQueryResponse,
  type GetBoardQueryResponse,
  type GetBoardsBySerialNumbersQueryResponse,
  type GetPopularBoardConfigsQueryResponse,
  type CreateBoardMutationResponse,
  type GetGradesQueryResponse,
  type GetAnglesQueryResponse,
  type GetSetterStatsQueryResponse,
  type GetClimbQueryVariables,
  type GetSessionSummaryQueryResponse,
  type GetSessionSummaryQueryVariables,
  type GetSessionHealthExportQueryResponse,
  type GetSessionHealthExportQueryVariables,
  type EndSessionMutationVariables,
  type EndSessionMutationResponse,
  type ToggleFavoriteMutationVariables,
  type ToggleFavoriteMutationResponse,
  GET_HOLD_OUTLINES,
  UPSERT_HOLD_OUTLINE_OVERRIDE,
  DELETE_HOLD_OUTLINE_OVERRIDE,
  type HoldOutlinesQueryResponse,
  type UpsertHoldOutlineOverrideMutationResponse,
  type DeleteHoldOutlineOverrideMutationResponse,
} from '../operations';

/** What a heart's FavoriteToggle event says beside the climb and the direction. */
export type FavoriteToggleTracking = {
  analyticsContext?: import('@boardsesh/analytics').AnalyticsEventProperties;
  source: string;
  layoutId: number;
  /** This phone holds the board's link. */
  connected: boolean;
};

type ToggleFavoriteVariables = ToggleFavoriteMutationVariables & {
  currentlyFavorited?: boolean;
  /**
   * Track the tap as FavoriteToggle. The toggle tracks it, not the caller, so
   * the event names the direction the toggle really went (see
   * `withCurrentFavorite`).
   */
  tracking?: FavoriteToggleTracking;
};

/** The per-climb heart's cache key: the backend keys a favourite on (board, climb, angle). */
function favoriteStatusQueryKey(input: ToggleFavoriteVariables['input']) {
  return ['favoriteStatus', input.boardName, input.climbUuid, input.angle] as const;
}

/**
 * The newest toggle per heart cache entry: the climb at one board and angle.
 * Separate from `favoriteToggleOrder`, which orders the per-climb list store: a
 * toggle at 25° must not lose the 40° heart's rollback, nor take it over.
 */
const favoriteStatusToggleOrder = new FavoriteToggleOrder();

function favoriteStatusOrderKey(input: ToggleFavoriteVariables['input']): string {
  return JSON.stringify(favoriteStatusQueryKey(input));
}

/**
 * Each toggle's place in `favoriteStatusToggleOrder`, for the one step that
 * runs without the `onMutate` context: the local write in `mutationFn`. React
 * Query hands both the same variables object.
 */
const favoriteStatusTokens = new WeakMap<ToggleFavoriteVariables, number>();

/**
 * How many toggles on each heart are still out. Only the newest one writes the
 * server's answer, but answers can come back in either order: when the older
 * tap lands last, the newest answer is stale. So the heart re-reads the server
 * once the last toggle on it settles, whichever that was.
 */
const favoriteStatusTogglesInFlight = new Map<string, number>();

function noteFavoriteStatusToggleStarted(orderKey: string): void {
  favoriteStatusTogglesInFlight.set(orderKey, (favoriteStatusTogglesInFlight.get(orderKey) ?? 0) + 1);
}

/** True when this was the last toggle still out on the heart. */
function noteFavoriteStatusToggleSettled(orderKey: string): boolean {
  const remaining = (favoriteStatusTogglesInFlight.get(orderKey) ?? 1) - 1;
  if (remaining > 0) {
    favoriteStatusTogglesInFlight.set(orderKey, remaining);
    return false;
  }
  favoriteStatusTogglesInFlight.delete(orderKey);
  return true;
}

function isNewestFavoriteStatusToggle(variables: ToggleFavoriteVariables, token: number | undefined): boolean {
  return token !== undefined && favoriteStatusToggleOrder.isLatest(favoriteStatusOrderKey(variables.input), token);
}

/**
 * What the climb's heart shows right now, read straight from its cache entry:
 * every toggle writes the entry the moment it is tapped, so this is already a
 * second tap's truth while the screens are still drawing the first. `undefined`
 * while nothing has read or written it.
 */
function readFavoriteStatusCache(
  queryClient: ReturnType<typeof useQueryClient>,
  input: ToggleFavoriteVariables['input'],
): boolean | undefined {
  return queryClient
    .getQueryData<FavoritesQueryResponse>(favoriteStatusQueryKey(input))
    ?.favorites.includes(input.climbUuid);
}

/** Pins the per-climb heart. The cached shape is the RAW GET_FAVORITES response (select runs on read). */
function setFavoriteStatusCache(
  queryClient: ReturnType<typeof useQueryClient>,
  input: ToggleFavoriteVariables['input'],
  favorited: boolean,
) {
  queryClient.setQueryData(favoriteStatusQueryKey(input), { favorites: favorited ? [input.climbUuid] : [] });
}

function graphqlFetchFromClient(): GraphQLFetch {
  return offlineWriteFetch;
}

function scheduleDrain(
  db: NonNullable<ReturnType<typeof getDatabaseHandle>>,
  queryClient: ReturnType<typeof useQueryClient>,
) {
  void drainMutationQueue(db, queryClient, graphqlFetchFromClient()).catch((error: unknown) => {
    if (__DEV__) {
      console.warn('[MutationQueue] drain failed after local write:', error);
    }
  });
}

// ============================================
// User Profile
// ============================================

export function useProfile(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['profile'],
    queryFn: () => getHttpClient().request<GetProfileQueryResponse>(GET_PROFILE),
    select: (data) => data.profile,
    enabled: options?.enabled ?? true,
  });
}

/**
 * Update the current user's display name and/or avatar URL. The mutation result
 * is written into the `['profile']` cache immediately, then invalidated so every
 * current-user consumer refreshes against the backend. The avatar image itself
 * is uploaded separately via `uploadAvatar` (REST), and its absolute URL is then
 * persisted here.
 */
export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpdateProfileInput) => {
      const response = await getHttpClient().request<UpdateProfileMutationResponse>(UPDATE_PROFILE, { input });
      return response.updateProfile;
    },
    onSuccess: (updatedProfile) => {
      queryClient.setQueryData<GetProfileQueryResponse>(['profile'], { profile: updatedProfile });
      queryClient.setQueryData<PublicUserProfile | null>(['publicProfile', updatedProfile.id], (cachedProfile) =>
        cachedProfile
          ? {
              ...cachedProfile,
              displayName: updatedProfile.displayName,
              avatarUrl: updatedProfile.avatarUrl,
            }
          : cachedProfile,
      );
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
      void queryClient.invalidateQueries({ queryKey: ['publicProfile', updatedProfile.id] });
    },
  });
}

// ============================================
// Board Queries
// ============================================

// The key lives in `../query-keys` because `useCrossBoardAddGate` reads this
// roster imperatively out of the cache; both sides import the one helper so the
// shape can't drift apart. Re-exported here for callers already on this barrel.
export { myBoardsQueryKey };

export function useMyBoards(input?: MyBoardsInput, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: myBoardsQueryKey(input),
    queryFn: () => getHttpClient().request<GetMyBoardsQueryResponse>(GET_MY_BOARDS, { input }),
    select: (data) => data.myBoards,
    enabled: options?.enabled ?? true,
  });
}

/**
 * One board by uuid. `staleTime: 0` makes this read refetch on arrival even
 * when the cache holds a fresh copy: a deep link must not act on a board a
 * staff removal changed a minute ago.
 */
export function useBoard(boardUuid: string | null, options?: { staleTime?: number }) {
  return useQuery({
    queryKey: ['board', boardUuid],
    queryFn: () => getHttpClient().request<GetBoardQueryResponse>(GET_BOARD, { boardUuid }),
    select: (data) => data.board,
    enabled: !!boardUuid,
    ...(options?.staleTime !== undefined ? { staleTime: options.staleTime } : {}),
  });
}

/**
 * One board by uuid, fetched imperatively. For the moments a board is identified
 * mid-interaction rather than at render — the duplicate-board prompt names an
 * existing board the user may not have in any loaded page (myBoards is
 * paginated), and it has to be resolved inside the tap handler. It also backs
 * the active-board self-heal: the backend follows merge tombstones, so a
 * merged-away uuid resolves to the surviving canonical board (a *different*
 * uuid) while a plain-deleted board resolves to `null`.
 */
export { useManagedMyGyms, useFollowedMyGyms } from './use-managed-my-gyms';
export { fetchBoardByUuid } from './fetch-board-by-uuid';

// `fetchAllMyBoards` — the paginated companion to `fetchBoardByUuid` — lives in
// its own module rather than here: the walk needs a unit test, and this barrel
// can't be imported under Vitest (it statically reaches react-native's Flow
// source, which Rolldown's scan refuses; see the `hooks-dual-write` exclusion in
// packages/mobile/vite.config.ts). Re-exported so callers keep one import path.
export { fetchAllMyBoards } from './fetch-all-my-boards';

// `useGymBoards` is split out for that same reason — it has its own suite —
// and re-exported here so gym callers keep one import path.
export { useGymBoards } from './use-gym-boards';
export {
  useExistingWallCandidates,
  fetchExistingWallCandidates,
  EXISTING_WALL_CANDIDATES_QUERY_KEY,
} from './use-existing-wall-candidates';

/**
 * A single gym by uuid, including the viewer's `canEdit` flag. Backs the
 * gym-edit screen (moderators reach it from the wall finder's edit affordance).
 * Disabled until a uuid resolves so the edit screen can pass `null` while routing.
 */
export function useGym(gymUuid: string | null) {
  return useQuery({
    queryKey: ['gym', gymUuid],
    queryFn: () => getHttpClient().request<GetGymQueryResponse>(GET_GYM, { gymUuid }),
    select: (data) => data.gym,
    enabled: !!gymUuid,
  });
}

/**
 * The gyms the signed-in user owns (and, once the backend broadens it, gyms they
 * help run). Backs the "My gyms" screen off the More tab. The `myGyms` query
 * scopes to the caller server-side, so no owner filter is passed here. Disabled
 * until signed in — an anonymous caller has no gyms and the query would 401.
 *
 * Requests the server-max page (50) in one shot rather than paginating: an owner
 * runs a handful of gyms, so 50 clears every realistic case and keeps the screen a
 * plain list instead of an `onEndReached` drain.
 */
export function useMyGyms(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['myGyms'],
    queryFn: () => getHttpClient().request<GetMyGymsQueryResponse>(GET_MY_GYMS, { input: { limit: 50 } }),
    select: (data) => data.myGyms,
    enabled: options?.enabled ?? true,
  });
}

/**
 * Resolve a named board by its URL slug (the `/b/{slug}` board-entity routes).
 * Returns the full shared board entity including its stored angle — used to turn
 * a session whose `boardPath` is a named-board shape into a usable board. The
 * non-hook {@link fetchBoardBySlug} backs the same lookup at join time, where a
 * hook can't run.
 */
export function fetchBoardBySlug(slug: string): Promise<UserBoard | null> {
  return getHttpClient()
    .request<GetBoardBySlugQueryResponse>(GET_BOARD_BY_SLUG, { slug })
    .then((data) => data.boardBySlug);
}

export function useBoardBySlug(slug: string | null, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['boardBySlug', slug],
    queryFn: () => getHttpClient().request<GetBoardBySlugQueryResponse>(GET_BOARD_BY_SLUG, { slug }),
    select: (data) => data.boardBySlug,
    enabled: (options?.enabled ?? true) && !!slug,
  });
}

export function useSearchBoards(input: SearchBoardsInput, enabled = true) {
  return useQuery({
    queryKey: ['searchBoards', input],
    queryFn: ({ signal }) => requestSearchBoards(input, signal),
    retry: shouldRetryBoardSearch,
    retryDelay: boardSearchRetryDelay,
    select: (data) => data.searchBoards,
    enabled,
  });
}

/**
 * Resolve boards for a set of serial numbers outside a hook — backs the create
 * flow's pre-submit serial-reuse check, where the lookup runs imperatively in a
 * submit handler rather than as a query.
 */
export function fetchBoardsBySerialNumbers(serialNumbers: string[]): Promise<UserBoard[]> {
  return getHttpClient()
    .request<GetBoardsBySerialNumbersQueryResponse>(GET_BOARDS_BY_SERIAL_NUMBERS, { serialNumbers })
    .then((data) => data.boardsBySerialNumbers);
}

/**
 * Resolve scanned controller serials to boards, scoped to the board type each
 * one advertised.
 *
 * Aurora numbers each board app separately, so a serial identifies a controller
 * only within a type. Without `advertisedTypes` this returns whichever board
 * carries the number — which is how an in-range Tension controller could be
 * offered as a stranger's Kilter board, and made active.
 *
 * Correlate typed BLE observations through a batch wrapper because stored
 * serial fields are owner-only. Untyped form lookups retain the legacy query.
 */
/** The serial lookup's query key prefix: an ask to climb reads it again, so a request card says Requested. */
export const BOARDS_BY_SERIAL_NUMBERS_QUERY_KEY = 'boardsBySerialNumbers';

export function useBoardsBySerialNumbers(
  serialNumbers: string[],
  advertisedTypes: AdvertisedBoardTypes = new Map(),
  /** Also ask for request cards (`fetchBoardsForObservedSerials`): the In range slot only. */
  { requestCards = false }: { requestCards?: boolean } = {},
) {
  // Sorted entries, not the map, so the key hashes stably across renders while
  // still changing when a late-arriving device name reveals a type. Memoized to
  // match useResolvedBleDeviceBoards: React Query's structural hashing already
  // prevents a spurious refetch, so this is about not re-sorting on every render
  // during a live scan (mobile performance checklist).
  const advertisedTypeEntries = useMemo(
    () => [...advertisedTypes].sort(([first], [second]) => first.localeCompare(second)),
    [advertisedTypes],
  );
  return useQuery({
    queryKey: [BOARDS_BY_SERIAL_NUMBERS_QUERY_KEY, serialNumbers, advertisedTypeEntries, requestCards],
    queryFn: () => fetchBoardsForObservedSerials(serialNumbers, advertisedTypes, { requestCards }),
    enabled: serialNumbers.length > 0,
  });
}

export function usePopularBoardConfigs(input?: PopularBoardConfigsInput, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['popularBoardConfigs', input],
    queryFn: () => getHttpClient().request<GetPopularBoardConfigsQueryResponse>(GET_POPULAR_BOARD_CONFIGS, { input }),
    select: (data) => data.popularBoardConfigs,
    // The popular set is server-cached and changes rarely; avoid refetch churn.
    staleTime: 60 * 60 * 1000,
    enabled: options?.enabled ?? true,
  });
}

/**
 * Boards near a set of coordinates, sorted by distance (the backend computes
 * `distanceMeters` via PostGIS when lat/long are supplied). Stays disabled
 * until coordinates resolve, so callers can pass `null` while awaiting a
 * location permission/fix.
 */
export function useNearbyBoards(
  coords: { latitude: number; longitude: number } | null,
  radiusKm = 1,
  query?: string,
  // Backend caps this at 50. The gym finder needs the higher ceiling so a dense
  // metro's gym-attached + standalone boards don't share a 20-row budget (which
  // would falsely show "no boards" for a gym whose boards fell outside the top
  // 20). The "Near you" carousel keeps the small default.
  limit = 20,
  // Filter to these board types (OR). Empty/undefined means no board-type filter.
  boardTypes?: BoardName[],
  // Filter to these layout / size ids (OR). Board-type-scoped on the UI side.
  layoutIds?: number[],
  sizeIds?: number[],
) {
  // Empty string means "no name filter" to the resolver; normalise to undefined
  // so the cache key and the request payload stay clean.
  const nameFilter = query && query.trim().length > 0 ? query.trim() : undefined;
  const typeFilter = boardTypes && boardTypes.length > 0 ? boardTypes : undefined;
  const layoutFilter = layoutIds && layoutIds.length > 0 ? layoutIds : undefined;
  const sizeFilter = sizeIds && sizeIds.length > 0 ? sizeIds : undefined;
  return useQuery({
    queryKey: [
      'nearbyBoards',
      coords,
      radiusKm,
      nameFilter,
      limit,
      typeFilter ?? null,
      layoutFilter ?? null,
      sizeFilter ?? null,
    ],
    queryFn: ({ signal }) =>
      requestSearchBoards(
        {
          latitude: coords?.latitude,
          longitude: coords?.longitude,
          radiusKm,
          limit,
          query: nameFilter,
          boardTypes: typeFilter,
          layoutIds: layoutFilter,
          sizeIds: sizeFilter,
        },
        signal,
      ),
    retry: shouldRetryBoardSearch,
    retryDelay: boardSearchRetryDelay,
    select: (data) => data.searchBoards,
    enabled: coords !== null,
    // Keep the previous boards visible while a new center/filter loads so the
    // gym-finder map doesn't blank its pins/list on every pan (the queryKey
    // changes when `coords` moves). Harmless for the "Near you" carousel, whose
    // key rarely changes.
    placeholderData: keepPreviousData,
  });
}

export function useNearbyGyms(
  coords: { latitude: number; longitude: number } | null,
  radiusKm = 50,
  query?: string,
  // Filter to gyms that have a board of one of these types (OR).
  boardTypes?: BoardName[],
  // Filter to gyms with a board matching these layout / size ids (OR). Combined
  // with boardTypes, all must match the SAME board (backend ANDs them in one
  // EXISTS). Board-type-scoped on the UI side.
  layoutIds?: number[],
  sizeIds?: number[],
  // Restrict to gyms with two or more distinct board types.
  multiBoardTypeOnly?: boolean,
  options?: { enabled?: boolean },
) {
  const nameFilter = query && query.trim().length > 0 ? query.trim() : undefined;
  const typeFilter = boardTypes && boardTypes.length > 0 ? boardTypes : undefined;
  const layoutFilter = layoutIds && layoutIds.length > 0 ? layoutIds : undefined;
  const sizeFilter = sizeIds && sizeIds.length > 0 ? sizeIds : undefined;
  const multiBoardTypeFilter = multiBoardTypeOnly ? true : undefined;
  return useQuery({
    queryKey: [
      'nearbyGyms',
      coords,
      radiusKm,
      nameFilter,
      typeFilter ?? null,
      layoutFilter ?? null,
      sizeFilter ?? null,
      multiBoardTypeFilter ?? null,
    ],
    queryFn: ({ signal }) =>
      getHttpClient().request<SearchGymsQueryResponse>({
        document: SEARCH_GYMS,
        signal,
        variables: {
          input: {
            latitude: coords?.latitude,
            longitude: coords?.longitude,
            radiusKm,
            limit: 50,
            query: nameFilter,
            boardTypes: typeFilter,
            layoutIds: layoutFilter,
            sizeIds: sizeFilter,
            multiBoardTypeOnly: multiBoardTypeFilter,
          },
        },
      }),
    select: (data) => data.searchGyms,
    // A name search stands on its own: `searchGyms` falls back to a text-only
    // lookup without coordinates, so the gym picker still works for someone who
    // declined location permission.
    enabled: (options?.enabled ?? true) && (coords !== null || nameFilter !== undefined),
    // See useNearbyBoards: keep prior gyms on screen while a panned center
    // refetches so markers/list don't flicker.
    placeholderData: keepPreviousData,
  });
}

export function useCreateBoard() {
  const queryClient = useQueryClient();
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const boardVisibilityRef = useRef(isBoardConfigVisible);
  boardVisibilityRef.current = isBoardConfigVisible;
  return useMutation({
    mutationFn: async (input: CreateBoardInput) => {
      if (!boardVisibilityRef.current(input)) {
        throw new Error('Board unavailable');
      }
      const response = await getHttpClient().request<CreateBoardMutationResponse>(CREATE_BOARD, { input });
      return response.createBoard;
    },
    onSuccess: () => {
      // A freshly created board should appear in the user's board list, and in
      // its gym's wall list the next time someone looks for it there.
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['existingWallCandidates'] });
    },
  });
}

/**
 * Edit a board the caller is authorised to edit (owner, or a community
 * admin/leader for the board type — the server enforces access via `canEdit`).
 * Config (layout/size/sets) can change too; existing ticks are preserved
 * server-side. Invalidate-only: `myBoards` carries enriched fields (counts,
 * sizeName) that can't be rebuilt client-side; also refresh the wall-finder
 * lists/pins so a moderator's edit from gym discovery shows without a reload.
 * Re-syncing the active board's denormalised AsyncStorage copy is the edit
 * screen's job — see `useSetActiveBoard`.
 */
export function useUpdateBoard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpdateBoardInput) => {
      const response = await getHttpClient().request<UpdateBoardMutationResponse>(UPDATE_BOARD, { input });
      return response.updateBoard;
    },
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['board', updated.uuid] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['searchBoards'] });
      void queryClient.invalidateQueries({ queryKey: GYM_BOARDS_QUERY_KEY });
    },
  });
}

/**
 * Change a spray wall's own fields — name, description, gym, angle and, the point
 * of it, its VISIBILITY.
 *
 * Visibility on a wall does not go through `updateBoard`: the server refuses a
 * visibility change on a spray board there (`SPRAY_WALL_VISIBILITY_ELSEWHERE`)
 * because flipping a wall public is not a board-row edit — it publishes the
 * wall's photo to the open web and starts pushing its climbs into feeds, and only
 * the owner may do it (`SPRAY_WALL_VISIBILITY_OWNER_ONLY`, which the edit screen
 * surfaces inline).
 *
 * `uuid` here is the wall's uuid, which IS its board uuid — so the same
 * invalidations as `useUpdateBoard`: the roster rows and the single-board cache
 * both carry `isPublic` / `isUnlisted`, and the wall finder's lists and pins show
 * or hide the wall on the strength of them.
 */
export function useUpdateSprayWall() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpdateSprayWallInput) => {
      const response = await getHttpClient().request<{ updateSprayWall: SprayWall }>(UPDATE_SPRAY_WALL, { input });
      return response.updateSprayWall;
    },
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['board', updated.uuid] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['searchBoards'] });
      void queryClient.invalidateQueries({ queryKey: GYM_BOARDS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ['sprayWallByLayout', updated.layoutId] });
      // The registered wall carries the slug and visibility Share reads
      // (`RegisteredSprayWall.share`), filled from the render payload. Without
      // this a public -> private flip kept handing out the public link and
      // warming its card until the registry's 10-minute revalidation.
      void invalidateSprayWallRenderData(queryClient, updated.uuid, updated.layoutId).catch(() => {});
    },
  });
}

/**
 * Edit a gym the viewer can edit (owner, gym admin, or community admin/leader
 * for one of its board types — the server enforces the access check). Invalidate
 * the single-gym cache plus the nearby-gym search results so the wall finder's
 * list/pins reflect the rename or visibility change without a manual reload.
 * Also refresh the board lists, whose rows render the gym's name (`gymName`), and
 * the My gyms list, whose rows render the gym's name/address.
 */
export function useUpdateGym() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpdateGymInput) => {
      const response = await getHttpClient().request<UpdateGymMutationResponse>(UPDATE_GYM, { input });
      return response.updateGym;
    },
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['gym', updated.uuid] });
      void queryClient.invalidateQueries({ queryKey: ['gymBySlug'] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyGyms'] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['myGyms'] });
    },
  });
}

/**
 * Whether the viewer may delete this gym themselves (`canDelete`) and, if not,
 * why (`deleteBlocker`). Its own query so a backend that doesn't know the
 * fields yet only costs the delete row (GET_GYM_DELETE_STATE). No retries: a
 * failure just leaves the row out.
 */
export function useGymDeleteState(gymUuid: string | null) {
  return useQuery({
    queryKey: ['gymDeleteState', gymUuid],
    queryFn: () => getHttpClient().request<GetGymDeleteStateQueryResponse>(GET_GYM_DELETE_STATE, { gymUuid }),
    select: (data) => (data.gym ? { canDelete: data.gym.canDelete, deleteBlocker: data.gym.deleteBlocker } : null),
    enabled: !!gymUuid,
    retry: false,
  });
}

/**
 * Delete a gym the viewer added (the server re-checks that nobody else is
 * affected). Every list that can show the gym, or a board's gym name, refreshes.
 */
export function useDeleteGym() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (gymUuid: string) => {
      const response = await getHttpClient().request<DeleteGymMutationResponse>(DELETE_GYM, { gymUuid });
      return response.deleteGym;
    },
    onSuccess: (_deleted, gymUuid) => {
      queryClient.removeQueries({ queryKey: ['gym', gymUuid] });
      queryClient.removeQueries({ queryKey: ['gymDeleteState', gymUuid] });
      void queryClient.invalidateQueries({ queryKey: ['gymBySlug'] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyGyms'] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['myGyms'] });
    },
  });
}

/**
 * Link a board you own to a gym, or unlink it by passing `gymUuid: null`.
 * Linking to a gym you don't run is allowed when the board sits within 150 m of
 * it — the server decides, and rejects with "not authorized" when it's too far,
 * so the caller should surface that failure rather than assume success.
 */
export function useLinkBoardToGym() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { boardUuid: string; gymUuid: string | null }) => {
      const response = await getHttpClient().request<LinkBoardToGymMutationResponse>(LINK_BOARD_TO_GYM, { input });
      return response.linkBoardToGym;
    },
    onSuccess: (_result, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['board', variables.boardUuid] });
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyGyms'] });
      void queryClient.invalidateQueries({ queryKey: GYM_BOARDS_QUERY_KEY });
    },
  });
}

/**
 * Gym staff taking a board someone else added off their gym's listing. The
 * board stays with its creator; the server also holds it off this gym, so the
 * creator can't link it straight back. The board's own creator removes it with
 * `useLinkBoardToGym` and a null gym instead. A synced board is refused with
 * `SYSTEM_BOARD_DELETE_INSTEAD` (see `isSystemBoardDeleteInsteadError`).
 */
export function useDetachBoardFromGym() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { boardUuid: string; gymUuid: string }) => {
      const response = await getHttpClient().request<DetachBoardFromGymMutationResponse>(DETACH_BOARD_FROM_GYM, {
        input,
      });
      return response.detachBoardFromGym;
    },
    onSuccess: (removed, variables) => {
      if (removed) {
        void retireGymReportingReceiptsForGym(queryClient, variables.gymUuid);
      }
      void queryClient.invalidateQueries({ queryKey: ['board', variables.boardUuid] });
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyGyms'] });
      void queryClient.invalidateQueries({ queryKey: ['gym', variables.gymUuid] });
      void queryClient.invalidateQueries({ queryKey: GYM_BOARDS_QUERY_KEY });
    },
  });
}

/**
 * The roster of a gym (owner, admins, editors, members) with each member's role.
 * Backs the write-access section on the gym-edit screen, where editors are given a
 * revoke action. Disabled until a uuid resolves.
 */
export function useGymMembers(gymUuid: string | null, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['gymMembers', gymUuid],
    queryFn: () => getHttpClient().request<GetGymMembersQueryResponse>(GET_GYM_MEMBERS, { input: { gymUuid } }),
    select: (data) => data.gymMembers,
    enabled: (options?.enabled ?? true) && !!gymUuid,
  });
}

/**
 * Grant a climber `editor` write access to a gym the viewer administers (owner,
 * gym admin, or community leader — the server enforces the grant permission).
 * Refresh the roster so the newly added editor appears, and the single-gym cache
 * in case the viewer's own capability flags change.
 */
export function useGrantGymWriteAccess() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: GrantGymWriteAccessInput) => {
      const response = await getHttpClient().request<GrantGymWriteAccessMutationResponse>(GRANT_GYM_WRITE_ACCESS, {
        input,
      });
      return response.grantGymWriteAccess;
    },
    onSuccess: (_granted, input) => {
      void queryClient.invalidateQueries({ queryKey: ['gymMembers', input.gymUuid] });
      void queryClient.invalidateQueries({ queryKey: ['gym', input.gymUuid] });
    },
  });
}

/**
 * Revoke a gym editor's write access. Refreshes the roster (the member drops back
 * to no role) and the single-gym cache.
 */
export function useRevokeGymWriteAccess() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: RevokeGymWriteAccessInput) => {
      const response = await getHttpClient().request<RevokeGymWriteAccessMutationResponse>(REVOKE_GYM_WRITE_ACCESS, {
        input,
      });
      return response.revokeGymWriteAccess;
    },
    onSuccess: (_revoked, input) => {
      void queryClient.invalidateQueries({ queryKey: ['gymMembers', input.gymUuid] });
      void queryClient.invalidateQueries({ queryKey: ['gym', input.gymUuid] });
    },
  });
}

/**
 * Start an ownership claim for a gym. With a `claimEmail` matching the gym's
 * website domain the server sends a verification email (`email_sent`); otherwise
 * the claim goes to admin review (`admin_review`), or lands immediately
 * (`approved`) when auto-approval is on and the gym is an unclaimed listing.
 * A domain mismatch rejects with a GraphQL error the caller surfaces inline.
 *
 * Only `approved` transfers ownership here, so that's the only status that
 * invalidates: the other two resolve later (emailed link, admin queue) and leave
 * the cached gym correct. Mirrors the `updateGym` invalidation set, since the
 * claimant's `canClaim` / edit access and gym membership all just changed.
 */
export function useRequestGymClaim() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: RequestGymClaimInput) => {
      const response = await getHttpClient().request<RequestGymClaimMutationResponse>(REQUEST_GYM_CLAIM, { input });
      return response.requestGymClaim;
    },
    onSuccess: (result, input) => {
      if (result.status !== 'approved') {
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['gym', input.gymUuid] });
      void queryClient.invalidateQueries({ queryKey: ['gymMembers', input.gymUuid] });
      // The new owner's board roster carries staff-only actions the cached
      // 5-minute copy was read without.
      void queryClient.invalidateQueries({ queryKey: GYM_BOARDS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ['myGyms'] });
      void queryClient.invalidateQueries({ queryKey: ['nearbyGyms'] });
    },
  });
}

/**
 * Soft-delete a board the user owns. `deleteBoard` takes a BARE `boardUuid`
 * (unlike `unfollowBoard`, which wraps it in `{ input }`). Clearing the active
 * board when the deleted one was active is the screen's responsibility.
 */
export function useDeleteBoard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (boardUuid: string) => {
      const response = await getHttpClient().request<DeleteBoardMutationResponse>(DELETE_BOARD, { boardUuid });
      return response.deleteBoard;
    },
    onSuccess: (_deleted, boardUuid) => {
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['board', boardUuid] });
    },
  });
}

/**
 * Follow someone else's public board so it lands in the user's My Boards list.
 * Takes the board (uuid + name) rather than a bare uuid so `onFollowed` can name
 * it. Idempotent on the server (`onConflictDoNothing`), so callers can fire it
 * without first checking whether the board is already followed. Invalidates
 * `myBoards` so the newly-followed board shows up.
 *
 * Used both by board discovery's adopt flow and by the create-board serial-reuse
 * flow ("Use the existing board" — see `boards/create.tsx`), which awaits
 * `mutateAsync` before navigating away rather than relying on the config
 * callbacks below.
 *
 * `onFollowed` runs from the config-level `onSuccess` — which the mutation itself
 * invokes, so it still fires after the calling screen unmounts. The adopt flow
 * navigates away before the follow resolves, so a per-call `mutate(_, {onSuccess})`
 * callback (gated on the observer still having listeners) would be dropped. UI
 * concerns (toast copy) stay with the caller via this injected callback.
 */
export function useFollowBoard(options?: {
  onFollowed?: (board: Pick<UserBoard, 'uuid' | 'name'>) => void;
  onFollowError?: (board: Pick<UserBoard, 'uuid' | 'name'>, error: unknown) => void;
}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (board: Pick<UserBoard, 'uuid' | 'name'>) => {
      const response = await getHttpClient().request<FollowBoardMutationResponse>(FOLLOW_BOARD, {
        input: { boardUuid: board.uuid },
      });
      return response.followBoard;
    },
    onSuccess: (_followed, board) => {
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      // A gym's wall list badges the walls the climber follows.
      void queryClient.invalidateQueries({ queryKey: ['existingWallCandidates'] });
      options?.onFollowed?.(board);
    },
    // Config-level (survives unmount, like onSuccess). A rejected follow otherwise
    // fails silently after we've navigated away — surface it to the caller.
    onError: (error, board) => {
      options?.onFollowError?.(board, error);
    },
  });
}

/**
 * Stop following someone else's board. `unfollowBoard` wraps the uuid in
 * `{ input: { boardUuid } }` (a FollowBoardInput) — NOT the bare arg shape that
 * `deleteBoard` uses. Reversible, so callers skip the confirm dialog.
 */
export function useUnfollowBoard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (boardUuid: string) => {
      const response = await getHttpClient().request<UnfollowBoardMutationResponse>(UNFOLLOW_BOARD, {
        input: { boardUuid },
      });
      return response.unfollowBoard;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
    },
  });
}

/**
 * Pin or unpin a board, which floats it to the front of "Your boards" (#4884).
 *
 * `refetchType: 'none'` is the whole point of the invalidation here: it marks
 * the list stale WITHOUT refetching the mounted observer. A plain invalidate
 * refetches immediately, the server returns the new order, and the card the
 * climber's finger is still on slides out from under it. Marking stale instead
 * means the reorder lands the next time the picker is opened.
 */
export function usePinBoard(options?: { onPinError?: (boardUuid: string, error: unknown) => void }) {
  const queryClient = useQueryClient();
  return useMutation({
    // Serialize every pin toggle behind one scope. Two fast taps on the same
    // card fire pin-then-unpin as two independent requests, and nothing stops
    // the server answering them out of order — leaving it pinned while the glyph
    // says otherwise until the next picker open. A scope makes the second wait
    // for the first to settle, so arrival order is dispatch order. Deliberately
    // not a `isPending` guard in the handler: that drops the tap the climber
    // meant, and puts a churning value in `onTogglePin`'s deps.
    scope: { id: 'pin-board' },
    mutationFn: async ({ boardUuid, pinned }: { boardUuid: string; pinned: boolean }) => {
      if (pinned) {
        const response = await getHttpClient().request<PinBoardMutationResponse>(PIN_BOARD, {
          input: { boardUuid },
        });
        return response.pinBoard;
      }
      const response = await getHttpClient().request<UnpinBoardMutationResponse>(UNPIN_BOARD, {
        input: { boardUuid },
      });
      return response.unpinBoard;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['myBoards'], refetchType: 'none' });
    },
    // Config-level, so a rejected pin still surfaces after the modal is
    // dismissed (same reasoning as useFollowBoard).
    onError: (error, variables) => {
      options?.onPinError?.(variables.boardUuid, error);
    },
  });
}

/**
 * Record that the climber opened this board — the recency half of the
 * "Your boards" ordering. Fire-and-forget: no invalidation (the ordering it
 * feeds is read on the next open, not now) and no retry.
 */
export function useRecordBoardOpened() {
  return useMutation({
    mutationFn: async (boardUuid: string) => {
      const response = await getHttpClient().request<RecordBoardOpenedMutationResponse>(RECORD_BOARD_OPENED, {
        input: { boardUuid },
      });
      return response.recordBoardOpened;
    },
  });
}

// ============================================
// Board Configuration
// ============================================

// Bundled grade taxonomy for the cold-offline case: grades are static V↔Font
// data, so the grade-range rail works with no signal even if the network grades
// were never fetched. Online refetches the board's real list.
//
// Board-aware, because the full 10-33 scale is not what every board offers:
// MoonBoard starts at 6A and Woods only carries the V-bands its own app grades
// in. Cold-offline used to hand every board the whole scale, so MoonBoard's rail
// offered sub-6A stops its online list never had — the offline rail now matches
// the online filter on both boards.
//
// Memoised per board name so the query's `placeholderData` is referentially
// stable: a fresh object each render reads as new data to React Query and
// re-runs `select` (and every grade consumer) on every render.
const offlineGradesByBoard = new Map<string, { grades: Grade[] }>();

function getOfflineGrades(boardName: string): { grades: Grade[] } {
  const cached = offlineGradesByBoard.get(boardName);
  if (cached) {
    return cached;
  }
  // An unrecognised board falls back to Kilter's full scale — the same list the
  // pre-board-aware code handed everyone, so an unknown board is never worse off.
  const grades = getGradesForBoard(toBoardName(boardName) ?? 'kilter').map((grade) => ({
    difficultyId: grade.difficulty_id,
    name: grade.difficulty_name,
  }));
  const response = { grades };
  offlineGradesByBoard.set(boardName, response);
  return response;
}

export function useGrades(boardName: string, enabled = true) {
  const offlineGrades = getOfflineGrades(boardName);
  return useQuery({
    queryKey: ['grades', boardName],
    queryFn: () => {
      // Grades are the same static data online/offline, so (unlike search) the
      // offline flag stays OUT of the key — no cache miss / refetch on every flip.
      if (!onlineManager.isOnline()) {
        return offlineGrades;
      }
      return getHttpClient().request<GetGradesQueryResponse>(GET_GRADES, { boardName });
    },
    select: (data) => data.grades,
    staleTime: 24 * 60 * 60 * 1000,
    // Bundled grades render immediately (and cover a cold-offline start); the
    // network refines the board's real list when online.
    placeholderData: offlineGrades,
    enabled: enabled && boardName.length > 0,
  });
}

export function useAngles(boardName: string, layoutId: number, enabled = true) {
  return useQuery({
    queryKey: ['angles', boardName, layoutId],
    queryFn: () => getHttpClient().request<GetAnglesQueryResponse>(GET_ANGLES, { boardName, layoutId }),
    select: (data) => data.angles,
    staleTime: 24 * 60 * 60 * 1000,
    enabled: enabled && boardName.length > 0 && layoutId > 0,
  });
}

// ============================================
// Climb Queries
// ============================================

export function useSearchClimbs(
  requestedInput: ClimbSearchInput,
  enabled = true,
  options?: { staleTime?: number; gcTime?: number },
) {
  // Grade filter follows the grade the rows are labelled with — see withGradeSource.
  const input = useGradeSourceSearchInput(requestedInput);
  const { userId } = useStoredUserId(!!input.onlyFollowedAuthors);
  // Keyed on input only — offlineAwareRequest is local-first and picks the source
  // live; a completed board sync invalidates ['searchClimbs'] to refresh it.
  return useQuery({
    queryKey: [...SEARCH_CLIMBS_QUERY_KEY, input, ...(input.onlyFollowedAuthors ? [userId] : [])],
    queryFn: () => offlineAwareRequest<SearchClimbsQueryResponse>(SEARCH_CLIMBS, { input }),
    select: (data) => data.searchClimbs,
    enabled: enabled && (!input.onlyFollowedAuthors || !!userId),
    // Preserve the provider's offlineFirst default for downloaded-board reads.
    ...(input.onlyFollowedAuthors ? { networkMode: 'always' as const } : {}),
    // undefined → React Query's defaults.
    staleTime: options?.staleTime,
    gcTime: options?.gcTime,
  });
}

export function useSearchClimbsCount(requestedInput: ClimbSearchInput, enabled = true) {
  // Same grade source as the list it counts, so "Show N" matches what Apply shows.
  const input = useGradeSourceSearchInput(requestedInput);
  const { userId } = useStoredUserId(!!input.onlyFollowedAuthors);
  return useQuery({
    queryKey: searchClimbsCountQueryKey(input, userId),
    queryFn: () => offlineAwareRequest<SearchClimbsCountQueryResponse>(SEARCH_CLIMBS_COUNT, { input }),
    select: (data) => data.searchClimbs.totalCount,
    enabled: enabled && (!input.onlyFollowedAuthors || !!userId),
    // Preserve the provider's offlineFirst default for downloaded-board reads.
    ...(input.onlyFollowedAuthors ? { networkMode: 'always' as const } : {}),
    // Hold the last count while a new filter set is in flight so the bar /
    // "Show N" button doesn't flicker to blank on every filter change.
    placeholderData: input.onlyFollowedAuthors ? undefined : (previous) => previous,
  });
}

export function useSetterStats(input: SetterStatsInput, enabled = true) {
  const { userId } = useStoredUserId(!!input.onlyFollowedAuthors);
  return useQuery({
    queryKey: ['setterStats', input, ...(input.onlyFollowedAuthors ? [userId] : [])],
    queryFn: () => offlineAwareRequest<GetSetterStatsQueryResponse>(GET_SETTER_STATS, { input }),
    select: (data) => data.setterStats,
    enabled: enabled && (!input.onlyFollowedAuthors || !!userId),
    // Preserve the provider's offlineFirst default for downloaded-board reads.
    ...(input.onlyFollowedAuthors ? { networkMode: 'always' as const } : {}),
    staleTime: 5 * 60 * 1000,
  });
}

/** The setter row's photos, network only; see the module. */
export { useSetterAvatars } from './use-setter-avatars';

export function useClimb(variables: GetClimbQueryVariables | null) {
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const eligibleVariables = variables && isBoardConfigVisible(variables) ? variables : null;
  const scopedVariables =
    eligibleVariables?.boardName === 'spray'
      ? {
          ...eligibleVariables,
          sprayWallUuid: eligibleVariables.sprayWallUuid ?? getSprayWall(eligibleVariables.layoutId)?.wallUuid,
        }
      : eligibleVariables;
  return useQuery({
    queryKey: [...CLIMB_QUERY_KEY, scopedVariables],
    queryFn: () =>
      offlineAwareRequest<GetClimbQueryResponse>(
        scopedVariables?.boardName === 'spray' ? GET_SPRAY_CLIMB : GET_CLIMB,
        scopedVariables!,
      ),
    select: (data) => data.climb,
    enabled: !!scopedVariables,
  });
}

/**
 * Delete a draft climb. The backend only permits deleting climbs that are
 * still drafts and owned by the caller. Busts the climb-search caches so the
 * deleted draft disappears from the drafts list (and any climb list) without a
 * manual reload.
 */
export { useDeleteDraftClimb } from './use-delete-draft-climb';

// ============================================
// Session Queries
// ============================================

export function useSessionSummary(sessionId: string | null) {
  return useQuery({
    queryKey: sessionSummaryQueryKey(sessionId),
    queryFn: () =>
      getHttpClient().request<GetSessionSummaryQueryResponse>(GET_SESSION_SUMMARY, {
        sessionId,
      } as GetSessionSummaryQueryVariables),
    select: (data) => data.sessionSummary,
    enabled: !!sessionId,
  });
}

export function useSessionHealthExport(sessionId: string | null) {
  return useQuery<SessionHealthExport | null>({
    queryKey: ['sessionHealthExport', sessionId],
    queryFn: async () => {
      const response = await getHttpClient().request<
        GetSessionHealthExportQueryResponse,
        GetSessionHealthExportQueryVariables
      >(GET_SESSION_HEALTH_EXPORT, {
        sessionId: sessionId!,
      });
      return response.sessionHealthExport;
    },
    enabled: !!sessionId,
  });
}

export function useEndSession() {
  return useMutation({
    mutationFn: async (variables: EndSessionMutationVariables) => {
      const response = await getHttpClient().request<EndSessionMutationResponse>(END_SESSION, variables);
      return response.endSession;
    },
  });
}

/**
 * Edit a session's name and/or notes (the creator-only `updateSession` mutation). Omitting a
 * field leaves it unchanged; an empty/whitespace value clears it — the server enforces both.
 * Works on active and ended sessions.
 *
 * Invalidation lives on the config-level `onSuccess` (not a per-call callback): the summary route can
 * navigate away before the mutation resolves, and an observer-gated `mutate(_, { onSuccess })` would be
 * dropped after unmount. Refreshes this session's detail + summary caches, the grouped/activity feeds
 * (their rows carry its notes) and the Logbook feeds (their session headers carry its name).
 */
export function useUpdateSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (variables: UpdateSessionVariables) => {
      const response = await getHttpClient().request<UpdateSessionResponse>(UPDATE_SESSION, variables);
      return response.updateSession;
    },
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['sessionDetail', updated.sessionId] });
      void queryClient.invalidateQueries({ queryKey: sessionSummaryQueryKey(updated.sessionId) });
      for (const feed of ['sessionGroupedFeed', 'activityFeed', 'userAscentsFeed', 'userGroupedAscentsFeed']) {
        void queryClient.invalidateQueries({ queryKey: [feed] });
      }
    },
  });
}

// ============================================
// Mutations
// ============================================

export function useToggleFavorite() {
  const queryClient = useQueryClient();
  const offlineEnabled = useOfflineDownloadsEnabled();

  const mutation = useMutation({
    mutationFn: async (variables: ToggleFavoriteVariables) => {
      const db = getDatabaseHandle();
      // Local-first only with the offline flag on; otherwise the plain network
      // toggle below — pre-offline behavior.
      if (offlineEnabled && db && typeof variables.currentlyFavorited === 'boolean') {
        if (variables.currentlyFavorited) {
          await removeFavoriteLocal(db, variables.input);
        } else {
          await addFavoriteLocal(db, variables.input);
        }

        const favorited = !variables.currentlyFavorited;
        // Pin the heart again now the local write is in: an ['favoriteStatus']
        // invalidation that landed during it (the offline read recovery) would
        // have read the PRE-toggle row. Only the newest tap on this heart pins
        // it, so a slow first tap can't land over a second. No network refetch:
        // it would race the queued mutation. The drainer invalidates
        // ['favoriteStatus'] once the queued write actually lands.
        if (isNewestFavoriteStatusToggle(variables, favoriteStatusTokens.get(variables))) {
          void queryClient.cancelQueries({ queryKey: favoriteStatusQueryKey(variables.input) });
          setFavoriteStatusCache(queryClient, variables.input, favorited);
        }
        scheduleDrain(db, queryClient);

        return { toggleFavorite: { favorited }, viaLocalQueue: true as const };
      }

      return getHttpClient().request<ToggleFavoriteMutationResponse>(TOGGLE_FAVORITE, {
        input: variables.input,
      });
    },
    // Keep the shared `favoritesStore` in step with the toggle so the climb
    // list's heart flips the moment you favourite from the play drawer or the
    // actions sheet — the list's batched fetch only covers uuids it hasn't
    // already seen, so it would never re-read this one on its own.
    //
    // Every write below is gated on this toggle still being the newest one for
    // the climb: with two taps in flight, whichever settles LAST must own the
    // heart, whether it succeeded or failed.
    onMutate: (variables) => {
      const token = favoriteToggleOrder.begin(variables.input.climbUuid);
      const statusToken = favoriteStatusToggleOrder.begin(favoriteStatusOrderKey(variables.input));
      favoriteStatusTokens.set(variables, statusToken);
      noteFavoriteStatusToggleStarted(favoriteStatusOrderKey(variables.input));
      if (variables.tracking && typeof variables.currentlyFavorited === 'boolean') {
        track(SHARED_EVENTS.FavoriteToggle, {
          ...variables.tracking.analyticsContext,
          action: variables.currentlyFavorited ? 'removed' : 'added',
          climbUuid: variables.input.climbUuid,
          boardName: variables.input.boardName,
          layoutId: variables.tracking.layoutId,
          source: variables.tracking.source,
          connected: variables.tracking.connected,
        });
      }
      // The store is a singleton scoped to one board+angle+user at a time. Note
      // which scope this toggle belongs to so a slow response can't write a 40°
      // result into a store the user has since re-scoped to 25°.
      const contextEpoch = favoritesStore.getContextEpoch();
      if (typeof variables.currentlyFavorited === 'boolean') {
        favoritesStore.setIsFavorited(variables.input.climbUuid, !variables.currentlyFavorited);
        // Every heart on this climb reads the same cache entry (the player's,
        // the MiniPlayer's, #6940), so they flip together. A fetch already in
        // flight would land the pre-toggle state over it.
        void queryClient.cancelQueries({ queryKey: favoriteStatusQueryKey(variables.input) });
        setFavoriteStatusCache(queryClient, variables.input, !variables.currentlyFavorited);
      }
      // Un-liking drops the climb from the cached Liked list now, on both the
      // queued and the online path (#5304). Liking it again puts back the row an
      // earlier un-like took out, so a re-like from the play drawer shows on the
      // Liked list underneath without a refetch (or a signal).
      if (variables.currentlyFavorited === true) {
        removeClimbFromLikedList(queryClient, variables.input.climbUuid);
      } else if (variables.currentlyFavorited === false) {
        restoreClimbToLikedList(queryClient, variables.input.climbUuid);
      }
      return { token, contextEpoch, statusToken };
    },
    onError: (_error, variables, context) => {
      if (typeof variables.currentlyFavorited !== 'boolean') {
        return;
      }
      // The heart's cache entry goes back unless a newer tap on it has moved it since.
      if (context && isNewestFavoriteStatusToggle(variables, context.statusToken)) {
        setFavoriteStatusCache(queryClient, variables.input, variables.currentlyFavorited);
      }
      // A newer toggle for this climb owns both the list store and the Liked rows.
      if (!context || !favoriteToggleOrder.isLatest(variables.input.climbUuid, context.token)) {
        return;
      }
      // The heart store is scoped to one board+angle+user, so only roll it back
      // while it is still scoped to where this toggle started.
      if (ownsFavoriteWrite(variables.input.climbUuid, context)) {
        favoritesStore.setIsFavorited(variables.input.climbUuid, variables.currentlyFavorited);
      }
      // Undo onMutate's Liked-list edit from the cache, since a refetch can fail
      // for the same lost connection that failed the toggle (#5304). A failed
      // un-like puts the row back; a failed like takes out the row onMutate put
      // back, and keeps it so a later like can restore it again. This runs even
      // after a board or angle change: onMutate edited every cached Liked view,
      // the board-independent one included, so the heart's scope doesn't decide it.
      if (variables.currentlyFavorited) {
        restoreClimbToLikedList(queryClient, variables.input.climbUuid);
      } else {
        removeClimbFromLikedList(queryClient, variables.input.climbUuid);
      }
    },
    onSettled: (data, _error, variables, context) => {
      if (!context) {
        return;
      }
      favoriteToggleOrder.settle(variables.input.climbUuid, context.token);
      const orderKey = favoriteStatusOrderKey(variables.input);
      favoriteStatusToggleOrder.settle(orderKey, context.statusToken);
      // The last toggle out re-reads the heart from the server, so answers that
      // came back out of order can't leave it wrong for the 5-minute staleTime.
      // Not on the local-queue path: the server doesn't know about that toggle
      // yet, and the drainer invalidates once it lands.
      const lastOut = noteFavoriteStatusToggleSettled(orderKey);
      if (lastOut && !(data && 'viaLocalQueue' in data)) {
        void queryClient.invalidateQueries({ queryKey: favoriteStatusQueryKey(variables.input) });
      }
    },
    onSuccess: (data, variables, context) => {
      // Same ownership test as the rollback above, written the same way round:
      // write only when this toggle still owns the climb's state. React Query
      // always hands back the onMutate context, so the null branch is
      // unreachable — it reads as "no claim, no write" rather than the opposite.
      if (context && ownsFavoriteWrite(variables.input.climbUuid, context)) {
        favoritesStore.setIsFavorited(variables.input.climbUuid, data.toggleFavorite.favorited);
      }
      void queryClient.invalidateQueries({ queryKey: SEARCH_CLIMBS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: INFINITE_SEARCH_CLIMBS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: SEARCH_CLIMBS_COUNT_QUERY_KEY });
      // Bust the per-climb favorite-status cache so a re-open reflects the new
      // state from the server, not a stale 5-min-cached value. Skipped on the
      // local-queue path, where the server does not know about the toggle yet —
      // the optimistic setQueryData above holds until the drainer's
      // post-landing invalidation.
      if (!('viaLocalQueue' in data)) {
        // Only the newest tap on this heart settles it. An older one landing
        // between two taps would flip it back for a moment, then forward again.
        // The re-read from the server waits for the last toggle out (onSettled).
        if (context && isNewestFavoriteStatusToggle(variables, context.statusToken)) {
          setFavoriteStatusCache(queryClient, variables.input, data.toggleFavorite.favorited);
        }
        // The Liked smart list (and its library count) would otherwise keep an
        // un-liked climb on screen for its 5-minute staleTime (#5304).
        // When the server confirms an un-like, the cached pages already lost the
        // climb in onMutate, so the list only needs marking stale (no refetch of
        // every loaded page, which would eat the shared smartPlaylist rate limit
        // Play's drain uses). A like adds a climb the cache may never have held,
        // so an on-screen Liked list refetches to show it.
        const unlikeConfirmed = variables.currentlyFavorited === true && !data.toggleFavorite.favorited;
        void queryClient.invalidateQueries({
          queryKey: LIKED_LIST_QUERY_KEY_PREFIX,
          refetchType: unlikeConfirmed ? 'none' : 'active',
        });
        void queryClient.invalidateQueries({ queryKey: [SMART_PLAYLIST_COUNTS_QUERY_KEY] });
      }
    },
  });

  // A caller says which way it is toggling from what it last drew, which can be
  // a tap behind: the heart's cache entry moves at the tap, but screens redraw
  // from it a moment later. A second tap in that moment would send the first
  // tap's starting value and toggle the same way twice. So the entry decides
  // whenever it has an answer, for every caller (the player's heart, its ⋯ row,
  // the MiniPlayer's heart). A caller that says nothing keeps the plain server
  // toggle. `onMutate` runs synchronously inside `mutate` and writes the flip,
  // so the very next call already reads it.
  const withCurrentFavorite = useCallback(
    (variables: ToggleFavoriteVariables): ToggleFavoriteVariables => {
      if (typeof variables.currentlyFavorited !== 'boolean') {
        return variables;
      }
      const cached = readFavoriteStatusCache(queryClient, variables.input);
      return cached === undefined || cached === variables.currentlyFavorited
        ? variables
        : { ...variables, currentlyFavorited: cached };
    },
    [queryClient],
  );
  const { mutate, mutateAsync } = mutation;
  const mutateFromCurrent = useCallback<typeof mutate>(
    (variables, options) => mutate(withCurrentFavorite(variables), options),
    [mutate, withCurrentFavorite],
  );
  const mutateAsyncFromCurrent = useCallback<typeof mutateAsync>(
    (variables, options) => mutateAsync(withCurrentFavorite(variables), options),
    [mutateAsync, withCurrentFavorite],
  );
  return useMemo(
    () => ({ ...mutation, mutate: mutateFromCurrent, mutateAsync: mutateAsyncFromCurrent }),
    [mutation, mutateFromCurrent, mutateAsyncFromCurrent],
  );
}

/**
 * Server-side favorite status for a single climb at the given angle. The
 * favorite key is (userId, boardName, climbUuid, angle) on the backend, so the
 * angle matters — favoriting at 40° is distinct from 25°. Disabled until a
 * `climbUuid` is supplied (and via `enabled`, so callers can gate it on a sheet
 * being open). Returns `true` when the climb is favorited at this angle.
 *
 * The session is part of the gate, not just the caller's `enabled`. `favorites`
 * is `requireAuthenticated` server-side, so for a signed-out reader this query
 * has exactly one outcome: an error. That used to be theoretical — nothing
 * signed-out could open the play drawer — and stopped being so when the web
 * export began rendering read-only climb URLs anonymously, where the drawer
 * opens with `enabled: isSheetOpen` and fires a guaranteed rejection on every
 * open. Gating here rather than only at the call site means a future consumer
 * cannot reintroduce it by forgetting.
 *
 * The cost is a provider dependency this hook did not used to have: it reads the
 * session off `useBoardAdapter()`, so it must be called under a
 * `BoardAdapterProvider` — mounted app-wide in `app/_layout.tsx` — and throws at
 * the hook rather than at query time outside one.
 */
export function useFavoriteStatus(
  boardName: string,
  climbUuid: string | null,
  angle: number,
  options?: { enabled?: boolean },
) {
  const { isAuthenticated } = useBoardAdapter();
  return useQuery({
    queryKey: ['favoriteStatus', boardName, climbUuid, angle],
    queryFn: () =>
      offlineAwareRequest<FavoritesQueryResponse>(GET_FAVORITES, {
        boardName,
        climbUuids: [climbUuid!],
        angle,
      }),
    select: (data) => data.favorites.includes(climbUuid!),
    enabled: (options?.enabled ?? true) && !!climbUuid && isAuthenticated,
    staleTime: 5 * 60 * 1000,
  });
}

// ============================================
// Beta Videos (Instagram + TikTok per climb)
// ============================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GET_USER_BETA_LINKS,
  ATTACH_BETA_LINK,
  type GetUserBetaLinksQueryResponse,
  type GetUserBetaLinksQueryVariables,
  type RecentBetaLinkGqlRow,
  type AttachBetaLinkMutationVariables,
  type AttachBetaLinkMutationResponse,
} from '@boardsesh/graphql/operations/beta-links';
import { betaLinkIdentity, isBetaVideoUrl, type BetaLink } from '@boardsesh/shared-schema';
import { mapBetaLink } from '../../beta-video-url';

export type RecentBetaVideo = Omit<RecentBetaLinkGqlRow, 'betaLink'> & {
  betaLink: BetaLink;
};

export { useBetaLinks } from './use-beta-links';
export { selectRecentBetaVideos, useRecentBetaLinks } from './use-recent-beta-links';

const USER_BETA_LINKS_PAGE_SIZE = 20;

export type UseUserBetaLinksResult = {
  /** Accumulated, deduped, video-only beta links across all loaded pages. */
  videos: RecentBetaVideo[];
  /** True while the first page is loading. */
  isLoading: boolean;
  /** True while a subsequent page is loading. */
  isLoadingMore: boolean;
  /** Whether the last page came back full (so there may be more). */
  hasMore: boolean;
  /** True when the first-page fetch failed. */
  hasError: boolean;
  loadMore: () => void;
  refetch: () => void;
};

/**
 * A climber's recent beta videos, offset-paginated for the profile shelf and
 * its "See all" grid. Public query (no auth token). Mirrors the offset-paging
 * shape of `useUserPlaylists`: page 0 on mount/userId-change, more pages on
 * `loadMore`, dedupe + video-only filter persisted across pages.
 */
export function useUserBetaLinks(
  userId: string | null | undefined,
  pageSize: number = USER_BETA_LINKS_PAGE_SIZE,
  enabled = true,
): UseUserBetaLinksResult {
  const [videos, setVideos] = useState<RecentBetaVideo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [hasError, setHasError] = useState(false);

  const seenIdentitiesRef = useRef<Set<string>>(new Set());
  const offsetRef = useRef(0);
  const hasMoreRef = useRef(false);
  const isFetchingRef = useRef(false);
  // Bumped on every reset (userId change) and refetch. A response whose
  // generation no longer matches is discarded, so a request still in flight
  // when the user navigates to another climber can't write the previous
  // climber's beta into the now-reset state (and can't free the fetch flag the
  // new request owns).
  const generationRef = useRef(0);

  const active = enabled && !!userId;

  const fetchPage = useCallback(
    async (offset: number, isInitial: boolean, generation: number) => {
      if (!userId) {
        return;
      }
      isFetchingRef.current = true;
      if (isInitial) {
        setIsLoading(true);
      } else {
        setIsLoadingMore(true);
      }

      try {
        const response = await getHttpClient().request<GetUserBetaLinksQueryResponse, GetUserBetaLinksQueryVariables>(
          GET_USER_BETA_LINKS,
          { userId, limit: pageSize, offset },
        );
        // A newer reset/refetch superseded this request while it was in flight.
        if (generation !== generationRef.current) {
          return;
        }

        const rows = response.userBetaLinks;
        const fresh: RecentBetaVideo[] = [];
        for (const betaRow of rows) {
          const betaLink = mapBetaLink(betaRow.betaLink);
          if (!isBetaVideoUrl(betaLink.link)) {
            continue;
          }
          const identity = betaLinkIdentity(betaLink.link);
          if (seenIdentitiesRef.current.has(identity)) {
            continue;
          }
          seenIdentitiesRef.current.add(identity);
          fresh.push({ ...betaRow, betaLink });
        }

        setVideos((prev) => (isInitial ? fresh : [...prev, ...fresh]));
        // Advance the DB offset by the requested page size — it must skip the
        // rows already fetched regardless of how many survived the video-only /
        // dedupe filter above. `hasMore` is a heuristic: a full raw page back
        // means there may be more.
        offsetRef.current = offset + pageSize;
        const more = rows.length === pageSize;
        setHasMore(more);
        hasMoreRef.current = more;
        setHasError(false);
      } catch (err: unknown) {
        if (generation !== generationRef.current) {
          return;
        }
        console.error('Failed to fetch user beta links:', err);
        if (isInitial) {
          setHasError(true);
        }
      } finally {
        // Only the current generation owns the shared loading/fetching flags; a
        // superseded request must not clear them out from under the new one.
        if (generation === generationRef.current) {
          if (isInitial) {
            setIsLoading(false);
          } else {
            setIsLoadingMore(false);
          }
          isFetchingRef.current = false;
        }
      }
    },
    [userId, pageSize],
  );

  // Reset every page-state ref + flag under a fresh generation and re-fetch page
  // 0. Shared by the userId-change effect and the manual refetch so both
  // supersede any in-flight request rather than being blocked by it (clearing
  // isFetchingRef) and clear the error overlay before retrying (setHasError).
  const startFresh = useCallback(() => {
    generationRef.current += 1;
    const generation = generationRef.current;
    seenIdentitiesRef.current = new Set();
    offsetRef.current = 0;
    hasMoreRef.current = false;
    isFetchingRef.current = false;
    setVideos([]);
    setHasMore(false);
    setHasError(false);
    if (!active) {
      setIsLoading(false);
      return;
    }
    void fetchPage(0, true, generation);
  }, [active, fetchPage]);

  useEffect(() => {
    startFresh();
  }, [startFresh]);

  const loadMore = useCallback(() => {
    if (hasMoreRef.current && !isFetchingRef.current) {
      void fetchPage(offsetRef.current, false, generationRef.current);
    }
  }, [fetchPage]);

  return { videos, isLoading, isLoadingMore, hasMore, hasError, loadMore, refetch: startFresh };
}

// ============================================
// Similar Climbs + Community stats (play drawer)
// ============================================

// Own module: it pulls in the offline source hook (expo-sqlite), which the
// barrel's unit tests mock out the same way as the other submodules.
export { useSimilarClimbs } from './use-similar-climbs';
export { useFollowingClimbLogs, useClimbDwell } from './use-following-climb-logs';
export { useClimbLogs, useClimbLogsPreview, flattenClimbLogPages } from './use-climb-logs';

/**
 * Per-angle stats for a climb (grade, stars, sends). Every consumer keeps the
 * newest entry per angle. Powers the Community "grade by angle" histogram and
 * the angle picker.
 *
 * offlineAwareRequest answers it from local board_climb_stats when the climb's
 * layout is downloaded (offline, and local-first while online), with the server
 * as the fallback; a completed stats sync invalidates ['climbStatsHistory'].
 */
export function useClimbStatsHistory(
  boardName: string,
  climbUuid: string | null,
  // `enabled: false` still hands back a cached answer, without asking for one.
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: ['climbStatsHistory', boardName, climbUuid],
    queryFn: () =>
      offlineAwareRequest<ClimbStatsHistoryResponse>(CLIMB_STATS_HISTORY, {
        boardName,
        climbUuid: climbUuid!,
      }),
    select: (data) => data.climbStatsHistory,
    enabled: !!climbUuid && (options?.enabled ?? true),
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * The nightly data-science Boardsesh grade for a climb at a given angle. Nullable
 * — the resolver returns null until the job has computed a row. `climbUuid` null
 * disables the query. Scoped by angle: the grade at 40° differs from 25°.
 */
export function useBoardseshGrade(
  boardName: string,
  climbUuid: string | null,
  angle: number,
  options?: { enabled?: boolean },
) {
  return useQuery({
    // offlineAwareRequest serves this from local board_climb_grades when the
    // board type is downloaded (offline, and local-first while online); a
    // completed board sync invalidates ['boardseshGrade'] to refresh it.
    queryKey: ['boardseshGrade', boardName, climbUuid, angle],
    queryFn: () =>
      offlineAwareRequest<BoardseshGradeResponse>(BOARDSESH_GRADE, {
        boardName,
        climbUuid: climbUuid!,
        angle,
      }),
    select: (data) => data.boardseshGrade,
    enabled: (options?.enabled ?? true) && !!climbUuid,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * Every computed Boardsesh grade for a climb, one row per angle (ascending).
 * Fetches the whole per-angle list in one request so the angle picker can show
 * the grade at each angle without a query per angle. `climbUuid` null disables
 * the query.
 */
export function useBoardseshGradesForAngles(
  boardName: string,
  climbUuid: string | null,
  options?: { enabled?: boolean },
) {
  return useQuery({
    // Local-first via offlineAwareRequest (reads all synced angles from
    // board_climb_grades when the climb's own layout is downloaded).
    queryKey: ['boardseshGradesForAngles', boardName, climbUuid],
    queryFn: () =>
      offlineAwareRequest<BoardseshGradesForAnglesResponse>(BOARDSESH_GRADES_FOR_ANGLES, {
        boardName,
        climbUuid: climbUuid!,
      }),
    select: (data) => data.boardseshGradesForAngles,
    enabled: (options?.enabled ?? true) && !!climbUuid,
    staleTime: 5 * 60 * 1000,
  });
}

export function useAttachBetaLink() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: AttachBetaLinkMutationVariables['input']) =>
      getHttpClient().request<AttachBetaLinkMutationResponse, AttachBetaLinkMutationVariables>(ATTACH_BETA_LINK, {
        input,
      }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['betaLinks', vars.boardType, vars.climbUuid] });
    },
  });
}

// Re-export feature-specific hooks that live alongside this barrel so the
// import surface from this directory stays a single path.
export { useInfiniteSearchClimbs } from './use-infinite-search-climbs';
export { useBetaLinkPreview } from './use-beta-link-preview';
export { useMobileClimbActionsData } from './use-mobile-climb-actions-data';
export {
  useAllBoardsTicks,
  useUserProfileStats,
  useUserClimbPercentile,
  useUserAscentsFeed,
  useUserGroupedAscentsFeed,
  useAscentCaptionMatches,
  useActivityFeed,
  useSessionGroupedFeed,
} from './use-you-data';
export { useYouProfileData } from './use-you-profile-data';
export {
  usePublicProfile,
  useFollowers,
  useFollowing,
  useSearchUsers,
  useToggleUserFollow,
  useUserClimbs,
  useMyDraftClimbs,
  fetchMyDraftClimbsPage,
  useVote,
  useBulkVoteSummaries,
  useComments,
  useAddComment,
} from './use-social';
export { useSessionDetail, useSessionPreview, useSessionOwnerUserId } from './use-session-detail';
// `use-notifications` is deliberately NOT re-exported here. Its `enabled` gate
// reads the stored auth token, so the module reaches expo-secure-store — and
// this barrel is imported by suites that mock only the GraphQL client, where
// any new native reach makes Rolldown's scan hit react-native's Flow source and
// fail the whole file. Its three consumers import it by path instead.
export { useDeleteAccountInfo, useDeleteAccount } from './use-delete-account';
// Integration hooks bind private results to the credential generation and read
// the native outbox. Import them directly to keep native I/O out of this barrel.

// ============================================
// Hold Outline Overrides (admin outline editor)
// ============================================

// Own module so hooks outside this barrel (useCatalogQuerySource) can use it
// without importing the barrel that imports them.
export { useIsAdmin } from './use-is-admin';

export type HoldOutlineConfigKey = { boardName: string; layoutId: number; sizeId: number };

/** Query key both the outline query and its mutations invalidate against. */
function holdOutlinesQueryKey(config: HoldOutlineConfigKey) {
  return ['holdOutlines', config.boardName, config.layoutId, config.sizeId] as const;
}

/**
 * The traced silhouettes the deployed shard ships for one board config, plus
 * every live override of every kind. The editor draws both — the shard as what
 * the tracer produced, the overrides as what a human corrected — so they arrive
 * side by side rather than merged.
 */
export function useHoldOutlines(config: HoldOutlineConfigKey | null, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: config ? holdOutlinesQueryKey(config) : ['holdOutlines', null],
    queryFn: () =>
      getHttpClient().request<HoldOutlinesQueryResponse>(GET_HOLD_OUTLINES, {
        input: { boardName: config?.boardName, layoutId: config?.layoutId, sizeId: config?.sizeId },
      }),
    select: (data) => data.holdOutlines,
    enabled: (options?.enabled ?? true) && config != null,
  });
}

/**
 * Store a hand-drawn ring for one placement and kind. The server re-validates
 * the ring (shape, bounds, and that it covers the placement centre) and rejects
 * anything it doesn't like, so the caller has to surface the failure rather than
 * assume the write landed.
 */
export function useUpsertHoldOutlineOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpsertHoldOutlineOverrideInput) => {
      const response = await getHttpClient().request<UpsertHoldOutlineOverrideMutationResponse>(
        UPSERT_HOLD_OUTLINE_OVERRIDE,
        { input },
      );
      return response.upsertHoldOutlineOverride;
    },
    // Splice the returned row into the cache rather than invalidating. The
    // mutation answers with the stored row, so the cache can be made exact
    // without a round trip — and a refetch would re-download the config's whole
    // traced shard set on every single save, which on a big Kilter layout is
    // thousands of polygons for a one-placement edit.
    onSuccess: (row, input) => {
      queryClient.setQueryData<HoldOutlinesQueryResponse>(
        holdOutlinesQueryKey({ boardName: input.boardName, layoutId: input.layoutId, sizeId: input.sizeId }),
        (previous) => (previous ? withHoldOutlineOverride(previous, row) : previous),
      );
    },
  });
}

/**
 * Drop one placement's override of one kind, reverting the renderer to whatever
 * the shard traced. Dropping a silhouette leaves any LED_INNER annotation
 * standing, and vice versa — the server keys on both.
 */
export function useDeleteHoldOutlineOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: DeleteHoldOutlineOverrideInput) => {
      const response = await getHttpClient().request<DeleteHoldOutlineOverrideMutationResponse>(
        DELETE_HOLD_OUTLINE_OVERRIDE,
        { input },
      );
      return response.deleteHoldOutlineOverride;
    },
    // Drop the row from the cache directly, for the same reason the upsert
    // splices: a revert must not re-download the whole shard set. `kind` is
    // optional on the input and defaults to SILHOUETTE server-side, so normalise
    // before matching or a bare revert would drop nothing.
    onSuccess: (_deleted, input) => {
      queryClient.setQueryData<HoldOutlinesQueryResponse>(
        holdOutlinesQueryKey({ boardName: input.boardName, layoutId: input.layoutId, sizeId: input.sizeId }),
        (previous) =>
          previous ? withoutHoldOutlineOverride(previous, input.placementId, input.kind ?? undefined) : previous,
      );
    },
  });
}
