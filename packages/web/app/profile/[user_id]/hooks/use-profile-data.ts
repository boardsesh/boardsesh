'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBrowserSession } from '@/app/components/providers/session-provider';
import { useIsRestoring, useQuery, useQueryClient } from '@tanstack/react-query';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import {
  GET_USER_TICKS,
  type GetUserTicksQueryVariables,
  type GetUserTicksQueryResponse,
  GET_USER_PROFILE_STATS,
  type GetUserProfileStatsQueryVariables,
  type GetUserProfileStatsQueryResponse,
  GET_USER_CLIMB_PERCENTILE,
  type GetUserClimbPercentileQueryResponse,
} from '@boardsesh/graphql/operations';
import { useSnackbar } from '@/app/components/providers/snackbar-provider';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { useGradeFormat } from '@/app/hooks/use-grade-format';
import {
  type UserProfile,
  type LogbookEntry,
  type UnifiedTimeframeType,
  BOARD_TYPES,
  getDifficultyMapping,
  buildLayoutNameLookup,
} from '../utils/profile-constants';
import { getGradeColor, getGradeTextColor } from '@/app/lib/grade-colors';
import { isAbortError } from '@/app/lib/is-abort-error';
import { PERSIST_MAX_AGE_MS } from '@/app/lib/react-query-idb-persister';
import {
  filterLogbookByTimeframe,
  buildAggregatedStackedBars,
  buildWeeklyBars,
  buildAggregatedFlashRedpointBars,
  buildStatisticsSummary,
  buildVPointsTimeline,
} from '../utils/chart-data-builders';
import { guardedFetch, isSessionSuperseded, shouldRetryQuery } from '@/app/lib/auth/session-guard';

type InitialData = {
  initialProfile?: UserProfile;
  initialProfileStats?: GetUserProfileStatsQueryResponse['userProfileStats'];
  initialPercentile?: GetUserClimbPercentileQueryResponse['userClimbPercentile'] | null;
  initialAllBoardsTicks?: Record<string, LogbookEntry[]>;
  initialLogbook?: LogbookEntry[];
  initialIsOwnProfile?: boolean;
  initialNotFound?: boolean;
};

type BoardTicks = Record<string, LogbookEntry[]>;

// Brief freshness window so consumers with SSR-seeded `initialData` (tagged
// with `initialDataUpdatedAt: Date.now()`) don't fire a redundant network
// request the moment they mount — `refetchOnMount` defaults to `true` for
// those queries, which means "refetch only if stale". The /you path has no
// initial data and uses `refetchOnMount: 'always'`, so the staleTime is
// irrelevant there: every visit triggers a background refetch.
const PROFILE_STALE_TIME_MS = 30 * 1000;

// A finite SSR gcTime would pin each request's QueryClient with four timers.
// Only the browser needs to match the lifetime of the persisted IDB cache.
const PROFILE_GC_TIME_MS = typeof window === 'undefined' ? Infinity : PERSIST_MAX_AGE_MS;
const STATS_QUERY_KEYS = ['userTicks', 'userProfileStats', 'userClimbPercentile'];
const ACTIVITY_QUERY_KEYS = new Set([...STATS_QUERY_KEYS, 'userBetaLinks']);

export function useProfileData(userId: string, initialData?: InitialData) {
  const { data: session, status: sessionStatus } = useBrowserSession();
  const { token } = useWsAuthToken();
  const { showMessage } = useSnackbar();
  const { gradeFormat } = useGradeFormat();
  const queryClient = useQueryClient();
  const isRestoring = useIsRestoring();

  const [selectedBoard, setSelectedBoard] = useState<string>('all');
  const [unifiedTimeframe, setUnifiedTimeframe] = useState<UnifiedTimeframeType>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');

  // Drives both the UI's "own profile" branches and whether we persist the
  // four queries to IDB. Persisting other users' profile data would let it
  // accumulate unbounded across one-off visits (capped only by 24h maxAge).
  //
  // First-render correctness depends on the `initialIsOwnProfile` seed:
  // /you passes `true`; /profile/[user_id] passes `viewerUserId === user_id`
  // from server-side auth. Without that seed, the value flips false → true
  // when NextAuth resolves on the next render, and queries created during
  // the loading window get `meta.persist = false`. React Query reads `meta`
  // from the latest options on every render, so the dehydrate predicate
  // picks up the flipped flag on the next persist tick — but make sure any
  // new caller passes `initialIsOwnProfile` to avoid a brief window where
  // the cache wouldn't be persisted.
  const isOwnProfile = session?.user?.id ? session.user.id === userId : (initialData?.initialIsOwnProfile ?? false);

  const profileInitial = initialData?.initialProfile;
  // Back/forward can replay a grant older than the browser's revocation.
  // Honor denials immediately. Check a conflicting grant with the server
  // before exposing either the profile or its activity snapshots.
  const previousProfileSeed = useRef<UserProfile | undefined>(undefined);
  const newSeed = profileInitial !== previousProfileSeed.current ? profileInitial : undefined;
  const prior = newSeed ? queryClient.getQueryState<UserProfile | null>(['userProfile', userId]) : undefined;
  // A public account can still have follower-only ticks. A conflicting follow
  // state or a stale decision needs a fresh check even on a public overview.
  const recheckAccess =
    !!newSeed &&
    !!prior &&
    (!prior.data ||
      newSeed.canViewActivity !== prior.data.canViewActivity ||
      newSeed.isFollowedByMe !== prior.data.isFollowedByMe ||
      prior.isInvalidated ||
      Date.now() - prior.dataUpdatedAt >= PROFILE_STALE_TIME_MS);
  const maskGrant =
    recheckAccess && newSeed.canViewActivity !== false && !!prior.data && prior.data.canViewActivity !== false;
  const incomingProfile = recheckAccess && (newSeed.canViewActivity !== false || !prior.data) ? undefined : newSeed;
  const profileQuery = useQuery<UserProfile | null>({
    queryKey: ['userProfile', userId],
    queryFn: async ({ signal }) => {
      const response = await guardedFetch(`/api/internal/profile/${userId}`, { signal });
      if (response.status === 404) {
        // A 404 must replace any previous grant. Throwing keeps the prior
        // data in React Query, where a failed retry can expose it again.
        return null;
      }
      if (!response.ok) {
        throw new Error('Failed to fetch profile');
      }
      const body = await response.json();
      return {
        id: body.id,
        email: body.email,
        name: body.name,
        image: body.image,
        profile: body.profile,
        credentials: body.credentials,
        followerCount: body.followerCount ?? 0,
        followingCount: body.followingCount ?? 0,
        isFollowedByMe: body.isFollowedByMe ?? false,
        isPrivate: body.isPrivate,
        canViewActivity: body.canViewActivity,
      } satisfies UserProfile;
    },
    enabled: !initialData?.initialNotFound,
    staleTime: PROFILE_STALE_TIME_MS,
    gcTime: PROFILE_GC_TIME_MS,
    refetchOnMount: profileInitial ? !recheckAccess : 'always',
    retry: shouldRetryQuery,
    initialData: incomingProfile,
    initialDataUpdatedAt: incomingProfile ? Date.now() : undefined,
    meta: { persist: isOwnProfile },
  });

  const { data: cachedProfile, error: profileError, refetch: refetchProfile } = profileQuery;
  useEffect(() => {
    previousProfileSeed.current = profileInitial;
    const queryKey = ['userProfile', userId];
    if (maskGrant) {
      // Drop the cached grant too, so a failed check cannot revive it.
      queryClient.getQueryCache().find({ queryKey, exact: true })?.setState({
        data: undefined,
        dataUpdatedAt: 0,
        error: null,
        status: 'pending',
      });
    } else if (incomingProfile && queryClient.getQueryData(queryKey) !== incomingProfile) {
      void queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, incomingProfile);
    }
    // Back navigation can also replay a denial from before a follow was
    // approved. Keep the denial in place until a fresh read confirms access.
    if (recheckAccess) {
      void refetchProfile({ cancelRefetch: false });
    }
  }, [incomingProfile, maskGrant, profileInitial, queryClient, recheckAccess, refetchProfile, userId]);

  const profile = maskGrant ? null : (incomingProfile ?? cachedProfile ?? null);
  const notFound = !!initialData?.initialNotFound || (!incomingProfile && cachedProfile === null);
  // Only the overview has a profile seed. The statistics page separately
  // authorizes each tick, including public sends from a private account.
  const activityVisible = !notFound && (!profileInitial || (profile !== null && profile.canViewActivity !== false));
  const activityEnabled = activityVisible && sessionStatus !== 'loading' && (!session?.user?.id || !!token);
  // A privacy change clears snapshots in place. React Query will reapply
  // initialData to an empty query, including stale props from browser history.
  // Recheck all related activity, including separately authorized public ticks.
  const canSeedActivity =
    activityVisible &&
    !!initialData &&
    (!profileInitial || !!incomingProfile) &&
    !(profileInitial ? [...ACTIVITY_QUERY_KEYS] : STATS_QUERY_KEYS).some((key) => {
      const snapshot = queryClient.getQueryState([key, userId]);
      return snapshot && snapshot.data === undefined;
    });
  const activitySeed = canSeedActivity ? initialData : undefined;

  // showMessage changes when the account does, so remember which error was already shown.
  const shownProfileErrorRef = useRef<unknown>(null);
  useEffect(() => {
    if (!profileError || shownProfileErrorRef.current === profileError) {
      return;
    }
    if (isAbortError(profileError) || isSessionSuperseded(profileError)) {
      return;
    }
    shownProfileErrorRef.current = profileError;
    console.error('Failed to fetch profile:', profileError);
    showMessage('Failed to load profile data', 'error');
  }, [profileError, showMessage]);

  // The other three queries don't surface a snackbar (the page still renders
  // partial data), but their failures shouldn't be silent in logs/Sentry.

  const ticksInitial = activitySeed?.initialAllBoardsTicks;
  const ticksQuery = useQuery<BoardTicks>({
    queryKey: ['userTicks', userId],
    enabled: activityEnabled,
    queryFn: async ({ signal }) => {
      const client = createGraphQLHttpClient(token);
      const collected: BoardTicks = {};
      await Promise.all(
        BOARD_TYPES.map(async (boardType) => {
          const variables: GetUserTicksQueryVariables = { userId, boardType };
          const response = await client.request<GetUserTicksQueryResponse>({
            document: GET_USER_TICKS,
            variables,
            signal,
          });
          collected[boardType] = response.userTicks.map((tick) => ({
            climbed_at: tick.climbedAt,
            difficulty: tick.difficulty,
            effectiveDifficulty: tick.effectiveDifficulty ?? null,
            tries: tick.attemptCount,
            angle: tick.angle,
            status: tick.status,
            layoutId: tick.layoutId,
            boardType,
            climbUuid: tick.climbUuid,
            boardDisplayName: tick.boardDisplayName,
          }));
        }),
      );
      return collected;
    },
    staleTime: PROFILE_STALE_TIME_MS,
    gcTime: PROFILE_GC_TIME_MS,
    refetchOnMount: ticksInitial ? true : 'always',
    initialData: ticksInitial,
    initialDataUpdatedAt: ticksInitial ? Date.now() : undefined,
    meta: { persist: isOwnProfile },
  });

  const profileStatsInitial = activitySeed?.initialProfileStats;
  const profileStatsQuery = useQuery<GetUserProfileStatsQueryResponse['userProfileStats']>({
    queryKey: ['userProfileStats', userId],
    enabled: activityEnabled,
    queryFn: async ({ signal }) => {
      const client = createGraphQLHttpClient(token);
      const variables: GetUserProfileStatsQueryVariables = { userId };
      const response = await client.request<GetUserProfileStatsQueryResponse>({
        document: GET_USER_PROFILE_STATS,
        variables,
        signal,
      });
      return response.userProfileStats;
    },
    staleTime: PROFILE_STALE_TIME_MS,
    gcTime: PROFILE_GC_TIME_MS,
    refetchOnMount: profileStatsInitial ? true : 'always',
    initialData: profileStatsInitial,
    initialDataUpdatedAt: profileStatsInitial ? Date.now() : undefined,
    meta: { persist: isOwnProfile },
  });

  // initialPercentile is `undefined` when no SSR seed was passed, and `null`
  // when SSR explicitly returned no percentile (e.g. user with zero climbs).
  // Treat both presences of a key as "have initial data" so a legitimate null
  // doesn't trigger an unnecessary refetch.
  const hasPercentileInitial = activitySeed ? 'initialPercentile' in activitySeed : false;
  const percentileInitial = activitySeed?.initialPercentile;
  const percentileQuery = useQuery<GetUserClimbPercentileQueryResponse['userClimbPercentile'] | null>({
    queryKey: ['userClimbPercentile', userId],
    enabled: activityEnabled,
    queryFn: async ({ signal }) => {
      const client = createGraphQLHttpClient(token);
      const response = await client.request<GetUserClimbPercentileQueryResponse>({
        document: GET_USER_CLIMB_PERCENTILE,
        variables: { userId },
        signal,
      });
      return response.userClimbPercentile;
    },
    staleTime: PROFILE_STALE_TIME_MS,
    gcTime: PROFILE_GC_TIME_MS,
    refetchOnMount: hasPercentileInitial ? true : 'always',
    initialData: percentileInitial,
    initialDataUpdatedAt: hasPercentileInitial ? Date.now() : undefined,
    meta: { persist: isOwnProfile },
  });

  useEffect(() => {
    const err = ticksQuery.error;
    if (!err || isAbortError(err)) {
      return;
    }
    console.error('Error fetching all boards ticks:', err);
  }, [ticksQuery.error]);

  useEffect(() => {
    const err = profileStatsQuery.error;
    if (!err || isAbortError(err)) {
      return;
    }
    console.error('Error fetching profile stats:', err);
  }, [profileStatsQuery.error]);

  useEffect(() => {
    const err = percentileQuery.error;
    if (!err || isAbortError(err)) {
      return;
    }
    console.error('Error fetching climb percentile:', err);
  }, [percentileQuery.error]);

  // Disabled observers can still read warm data. Mask it immediately and
  // clear the snapshots in place, like the privacy bridge. Removing a query
  // with mounted observers would orphan its 24-hour timer on unsubscribe.
  useEffect(() => {
    if (profileInitial && !activityVisible) {
      const activityQueries = queryClient.getQueryCache().findAll({
        type: 'inactive',
        predicate: ({ queryKey }) => queryKey[1] === userId && ACTIVITY_QUERY_KEYS.has(String(queryKey[0])),
      });
      for (const query of activityQueries) {
        void query.cancel({ revert: true });
        query.setState({ data: undefined, dataUpdatedAt: 0, error: null, status: 'pending' });
      }
    }
  }, [activityVisible, profileInitial, queryClient, userId]);

  const profileStats = activityVisible ? (profileStatsQuery.data ?? null) : null;
  const percentile = activityVisible ? (percentileQuery.data ?? null) : null;
  const allBoardsTicks = useMemo<BoardTicks>(
    () => (activityVisible ? (ticksQuery.data ?? {}) : {}),
    [activityVisible, ticksQuery.data],
  );

  const setProfile = useCallback(
    (next: UserProfile) => {
      // A follow action supersedes any access check started on navigation.
      const queryKey = ['userProfile', userId];
      void queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<UserProfile>(queryKey, next);
    },
    [queryClient, userId],
  );

  // `loading` is the first-paint gate. Only show it when there's genuinely no
  // data to render — if SSR seeded `initialData` we want to render immediately
  // even while the persister is still hydrating from IDB in the background.
  const loading = !notFound && !profile && (maskGrant || isRestoring || profileQuery.isPending);
  const loadingAggregated = activityVisible && !ticksQuery.data && (isRestoring || ticksQuery.isPending);
  const loadingProfileStats = activityVisible && !profileStats && (isRestoring || profileStatsQuery.isPending);

  // Filter allBoardsTicks by selected board
  const filteredBoardsTicks = useMemo<BoardTicks>(() => {
    if (selectedBoard === 'all') {
      return allBoardsTicks;
    }
    return { [selectedBoard]: allBoardsTicks[selectedBoard] || [] };
  }, [allBoardsTicks, selectedBoard]);

  // Flat logbook from filtered boards, with timeframe applied
  const filteredLogbook = useMemo(() => {
    const flat = Object.values(filteredBoardsTicks).flat();
    return filterLogbookByTimeframe(flat, unifiedTimeframe, fromDate, toDate);
  }, [filteredBoardsTicks, unifiedTimeframe, fromDate, toDate]);

  const aggregatedStackedBars = useMemo(
    () => buildAggregatedStackedBars(filteredBoardsTicks, unifiedTimeframe, gradeFormat, fromDate, toDate),
    [filteredBoardsTicks, unifiedTimeframe, gradeFormat, fromDate, toDate],
  );

  const weeklyBars = useMemo(
    () => buildWeeklyBars(filteredLogbook, undefined, undefined, gradeFormat),
    [filteredLogbook, gradeFormat],
  );

  const aggregatedFlashRedpointBars = useMemo(
    () => buildAggregatedFlashRedpointBars(filteredBoardsTicks, unifiedTimeframe, gradeFormat, fromDate, toDate),
    [filteredBoardsTicks, unifiedTimeframe, gradeFormat, fromDate, toDate],
  );

  const statisticsSummary = useMemo(
    // Wall names (spray walls) come from the tick data: the profile-stats
    // aggregate itself only carries layout ids, and it is lifetime/unfiltered,
    // so the lookup spans every board, not just the selected one.
    () => buildStatisticsSummary(profileStats, gradeFormat, buildLayoutNameLookup(allBoardsTicks)),
    [profileStats, gradeFormat, allBoardsTicks],
  );

  const vPointsTimeline = useMemo(
    () => buildVPointsTimeline(filteredBoardsTicks, unifiedTimeframe, fromDate, toDate),
    [filteredBoardsTicks, unifiedTimeframe, fromDate, toDate],
  );

  // Compute hardest send and hardest flash from filtered ticks
  const { hardestSend, hardestFlash } = useMemo(() => {
    let maxSendDifficulty = -1;
    let maxFlashDifficulty = -1;
    let hardestSendBoard: string | null = null;
    let hardestFlashBoard: string | null = null;

    for (const [boardType, ticks] of Object.entries(filteredBoardsTicks)) {
      for (const tick of ticks) {
        // Prefer the server-coalesced consensus value; fall back to the raw
        // override when absent (test fixtures, transient optimistic writes).
        const grade = tick.effectiveDifficulty ?? tick.difficulty;
        if (grade == null) {
          continue;
        }
        if ((tick.status === 'send' || tick.status === 'flash') && grade > maxSendDifficulty) {
          maxSendDifficulty = grade;
          hardestSendBoard = boardType;
        }
        if (tick.status === 'flash' && grade > maxFlashDifficulty) {
          maxFlashDifficulty = grade;
          hardestFlashBoard = boardType;
        }
      }
    }

    // Labelled on the hardest tick's board: MoonBoard's 6A reads V2.
    const makeHighlight = (difficulty: number, status: 'send' | 'flash', boardType: string | null) => {
      const label = getDifficultyMapping(gradeFormat, boardType)[difficulty] ?? `${difficulty}`;
      const color = getGradeColor(label) ?? 'var(--neutral-200)';
      const textColor = getGradeTextColor(color);
      return { label, color, textColor, status };
    };

    return {
      hardestSend: maxSendDifficulty >= 0 ? makeHighlight(maxSendDifficulty, 'send', hardestSendBoard) : null,
      hardestFlash: maxFlashDifficulty >= 0 ? makeHighlight(maxFlashDifficulty, 'flash', hardestFlashBoard) : null,
    };
  }, [filteredBoardsTicks, gradeFormat]);

  return {
    // Profile state
    loading,
    notFound,
    profile,
    canSeedActivity,
    setProfile,
    isOwnProfile,

    // Board selection
    selectedBoard,
    setSelectedBoard,

    // Unified filters
    unifiedTimeframe,
    setUnifiedTimeframe,
    fromDate,
    setFromDate,
    toDate,
    setToDate,

    // Board stats
    allBoardsTicks,
    filteredLogbook,
    weeklyBars,

    // Aggregated stats
    loadingAggregated,
    aggregatedStackedBars,
    aggregatedFlashRedpointBars,

    // Profile stats summary
    loadingProfileStats,
    layoutStats: profileStats?.layoutStats ?? [],
    statisticsSummary,
    hardestSend,
    hardestFlash,

    // V-Points timeline
    vPointsTimeline,

    // Percentile ranking
    percentile,
  };
}
