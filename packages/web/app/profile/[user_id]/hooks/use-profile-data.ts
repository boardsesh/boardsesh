'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBrowserSession } from '@/app/components/providers/session-provider';
import { useIsRestoring, useQuery, useQueryClient } from '@tanstack/react-query';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import {
  GET_PROFILE_CHARTS,
  type GetProfileChartsQueryResponse,
  type ProfileChartData,
  type ProfileSummaryInput,
  GET_USER_PROFILE_STATS,
  type GetUserProfileStatsQueryVariables,
  type GetUserProfileStatsQueryResponse,
  GET_USER_CLIMB_PERCENTILE,
  type GetUserClimbPercentileQueryResponse,
} from '@boardsesh/graphql/operations';
import { useSnackbar } from '@/app/components/providers/snackbar-provider';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { useGradeFormat } from '@/app/hooks/use-grade-format';
import { type UserProfile, type UnifiedTimeframeType } from '../utils/profile-constants';
import { getGradeColor, getGradeTextColor } from '@/app/lib/grade-colors';
import { isAbortError } from '@/app/lib/is-abort-error';
import { PERSIST_MAX_AGE_MS } from '@/app/lib/react-query-idb-persister';
import {
  colorStackedBars,
  colorWeeklyBars,
  colorGroupedBars,
  buildStatisticsSummary,
  colorVPointsTimeline,
} from '../utils/chart-data-builders';
import {
  guardedFetch,
  isSessionSuperseded,
  sessionViewerKey,
  sessionViewerOf,
  shouldRetryQuery,
} from '@/app/lib/auth/session-guard';

type InitialData = {
  initialProfile?: UserProfile;
  initialProfileStats?: GetUserProfileStatsQueryResponse['userProfileStats'];
  initialPercentile?: GetUserClimbPercentileQueryResponse['userClimbPercentile'] | null;
  initialIsOwnProfile?: boolean;
  initialNotFound?: boolean;
};

function gradeHighlight(grade: { label: string } | null | undefined, status: 'send' | 'flash') {
  if (!grade) {
    return null;
  }
  const color = getGradeColor(grade.label) ?? 'var(--neutral-200)';
  return { label: grade.label, color, textColor: getGradeTextColor(color), status };
}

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
const ACTIVITY_QUERY_KEYS = new Set([...STATS_QUERY_KEYS, 'userBetaLinks', 'ascentsFeed']);

export function useProfileData(userId: string, initialData?: InitialData) {
  const { data: session, status: sessionStatus } = useBrowserSession();
  const { token, isLoading: tokenLoading } = useWsAuthToken();
  const { showMessage } = useSnackbar();
  const { gradeFormat } = useGradeFormat();
  const queryClient = useQueryClient();
  const isRestoring = useIsRestoring();

  const [selectedBoard, setSelectedBoard] = useState<string>('all');
  const [timeframe, setUnifiedTimeframe] = useState<UnifiedTimeframeType>('all');
  const allowCustomDates = !!session?.user?.id;
  const unifiedTimeframe = !allowCustomDates && timeframe === 'custom' ? 'all' : timeframe;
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
  const missingToken = !!session?.user?.id && !token;
  const activityEnabled = activityVisible && sessionStatus !== 'loading' && !missingToken;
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

  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const chartViewer = sessionViewerKey(sessionViewerOf(session));
  const chartInput: ProfileSummaryInput = {
    period: 'allTime',
    boardType: selectedBoard === 'all' ? null : selectedBoard,
    timeZone,
    charts: {
      comparisonMode: 'trailing',
      timeframe: unifiedTimeframe,
      gradeFormat,
      fromDate: unifiedTimeframe === 'custom' ? fromDate || null : null,
      toDate: unifiedTimeframe === 'custom' ? toDate || null : null,
    },
  };
  const chartsQuery = useQuery<ProfileChartData>({
    // Preserve the invalidation prefix while keeping old raw-tick caches and
    // every viewer, zone and chart scope in separate entries.
    queryKey: ['userTicks', userId, 'charts', chartViewer, chartInput] as const,
    placeholderData: (previous, query) => {
      if (!activityEnabled || !query || query.state.isInvalidated) {
        return undefined;
      }
      return query.queryKey[1] === userId && query.queryKey[3] === chartViewer ? previous : undefined;
    },
    enabled: activityEnabled,
    queryFn: async ({ signal }) => {
      const response = await createGraphQLHttpClient(token).request<GetProfileChartsQueryResponse>({
        document: GET_PROFILE_CHARTS,
        variables: { userId, input: chartInput },
        signal,
      });
      if (!response.profileSummary.charts) {
        throw new Error('Missing profile charts');
      }
      return response.profileSummary.charts;
    },
    staleTime: PROFILE_STALE_TIME_MS,
    gcTime: PROFILE_GC_TIME_MS,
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
    const err = chartsQuery.error;
    if (!err || isAbortError(err)) {
      return;
    }
    console.error('Error fetching profile charts:', err);
  }, [chartsQuery.error]);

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
  // A paused filter request no longer shows a refresh indicator. Do not
  // let the previous scope's chart stand in as the result for this one.
  const showChart = activityEnabled && (!chartsQuery.isPlaceholderData || chartsQuery.isFetching);
  const charts = showChart ? chartsQuery.data : undefined;
  const chartsUnavailable = activityEnabled && !charts && (chartsQuery.isPaused || chartsQuery.isError);
  const tokenUnavailable =
    activityVisible && sessionStatus !== 'loading' && missingToken && !tokenLoading && !isRestoring;
  const chartFailure =
    tokenUnavailable || chartsUnavailable
      ? {
          offline: chartsQuery.isPaused,
          retry: () => {
            if (tokenUnavailable) {
              void queryClient.invalidateQueries({ queryKey: ['wsAuthToken'] });
            } else {
              void chartsQuery.refetch();
            }
          },
        }
      : null;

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
  const loadingAggregated = activityVisible && !charts && !chartFailure && (isRestoring || chartsQuery.isPending);
  const loadingProfileStats = activityVisible && !profileStats && (isRestoring || profileStatsQuery.isPending);

  const statisticsSummary = useMemo(
    () =>
      buildStatisticsSummary(
        profileStats,
        gradeFormat,
        new Map(charts?.layoutNames.map(({ key, label }) => [key, label])),
      ),
    [profileStats, gradeFormat, charts],
  );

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
    allowCustomDates,
    refreshingCharts: showChart && chartsQuery.isPlaceholderData,
    chartFailure,
    unifiedTimeframe,
    setUnifiedTimeframe,
    fromDate,
    setFromDate,
    toDate,
    setToDate,

    // Board stats
    activityCount: charts?.activityCount ?? null,
    weeklyBars: colorWeeklyBars(charts?.weeklyBars ?? null),
    overviewBars: colorWeeklyBars(charts?.overviewBars ?? null),

    // Aggregated stats
    loadingAggregated,
    aggregatedStackedBars: colorStackedBars(charts?.aggregatedStackedBars ?? null),
    aggregatedFlashRedpointBars: colorGroupedBars(charts?.aggregatedFlashRedpointBars ?? null),

    // Profile stats summary
    loadingProfileStats,
    layoutStats: profileStats?.layoutStats ?? [],
    statisticsSummary,
    hardestSend: gradeHighlight(charts?.hardestSend, 'send'),
    hardestFlash: gradeHighlight(charts?.hardestFlash, 'flash'),

    // V-Points timeline
    vPointsTimeline: colorVPointsTimeline(charts?.vPointsTimeline ?? null),

    // Percentile ranking
    percentile,
  };
}
