import {
  GET_PROFILE_BENCHMARKS,
  type GetProfileBenchmarksQueryResponse,
  type GetProfileBenchmarksVariables,
  type ProfileBenchmarksData,
  type ProfileBenchmarksInput,
} from '@boardsesh/graphql/operations';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { getHttpClient } from '../graphql/client';
import { profileSummaryTimeZone } from '../profile-summary/use-profile-summary';
import { isSameBenchmarkSetup } from './benchmark-model';

export const PROFILE_BENCHMARKS_QUERY_KEY = 'profileBenchmarks';

/** One board, layout and angle: the unit a benchmark list is counted per. */
export type BenchmarkSetupRequest = { boardType: string; layoutId: number; angle: number };

/** The Profile scope's board, or every board when null. The period never changes the counts. */
export type BenchmarkScopeRequest = { boardType: string | null; layoutId: number | null };

export function profileBenchmarksQueryKey(
  userId: string,
  scope: BenchmarkScopeRequest,
  setup: BenchmarkSetupRequest | null,
  timeZone: string,
) {
  return [
    PROFILE_BENCHMARKS_QUERY_KEY,
    userId,
    scope.boardType,
    scope.layoutId,
    setup?.boardType ?? null,
    setup?.layoutId ?? null,
    setup?.angle ?? null,
    timeZone,
  ] as const;
}

/** A recap's month (`YYYY-MM`) or year: fills `period`, never the counts. */
export type BenchmarkPeriodRequest = { month: string } | { year: number };

/** The request: the scope's board (and layout), the setup when one is picked, the recap's period if any. */
export function profileBenchmarksVariables(
  userId: string,
  scope: BenchmarkScopeRequest,
  setup: BenchmarkSetupRequest | null,
  timeZone: string,
  period: BenchmarkPeriodRequest | null = null,
): GetProfileBenchmarksVariables {
  const input: ProfileBenchmarksInput = { timeZone };
  if (period) {
    if ('month' in period) {
      input.month = period.month;
    } else {
      input.year = period.year;
    }
  }
  if (scope.boardType !== null) {
    input.boardType = scope.boardType;
    if (scope.layoutId !== null) {
      input.layoutId = scope.layoutId;
    }
  }
  if (setup) {
    input.setup = setup;
  }
  return { userId, input };
}

export type UseProfileBenchmarksInput = {
  /** Whose profile. Undefined while the signed-in account resolves. */
  userId: string | undefined;
  scope: BenchmarkScopeRequest;
  /** A setup picked on the detail screen. Null asks for the default: the setup with the most benchmark sends. */
  setup: BenchmarkSetupRequest | null;
  enabled?: boolean;
};

export type ProfileBenchmarksResult = {
  /** The answer on screen: this request's, or the one before while this one loads. */
  data: ProfileBenchmarksData | null;
  /** True when `data` answers the request, not a stand-in from the one before. */
  isCurrent: boolean;
  query: UseQueryResult<ProfileBenchmarksData>;
};

/**
 * A climber's benchmark completion (`profileBenchmarks`): cumulative counts per
 * grade for one setup. Nothing is kept across launches: a failed or offline read
 * leaves `data` null and the card hides. An older backend without the query
 * fails validation and hides it the same way. docs/data/benchmark-completion.md.
 */
export function useProfileBenchmarks({
  userId,
  scope,
  setup,
  enabled = true,
}: UseProfileBenchmarksInput): ProfileBenchmarksResult {
  const timeZone = profileSummaryTimeZone();
  const queryClient = useQueryClient();
  // The card asked without a setup and got its default; opening that setup on the detail screen
  // starts from the card's answer (the same counts) instead of asking again.
  const seed = (): { data: ProfileBenchmarksData; updatedAt: number } | undefined => {
    if (!setup || !userId) {
      return undefined;
    }
    const key = profileBenchmarksQueryKey(userId, scope, null, timeZone);
    const data = queryClient.getQueryData<ProfileBenchmarksData>(key);
    const answered = data?.setup;
    if (!data || !answered || !isSameBenchmarkSetup(answered, setup)) {
      return undefined;
    }
    return { data, updatedAt: queryClient.getQueryState(key)?.dataUpdatedAt ?? 0 };
  };
  const query = useQuery({
    queryKey: profileBenchmarksQueryKey(userId ?? '', scope, setup, timeZone),
    queryFn: async () => {
      if (!userId) {
        throw new Error('Cannot load benchmark completion without a user id.');
      }
      const response = await getHttpClient().request<GetProfileBenchmarksQueryResponse, GetProfileBenchmarksVariables>(
        GET_PROFILE_BENCHMARKS,
        profileBenchmarksVariables(userId, scope, setup, timeZone),
      );
      return response.profileBenchmarks;
    },
    enabled: enabled && !!userId,
    // The scope or setup before stands in while this one loads, never another climber's.
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === (userId ?? '') ? previousData : undefined,
    initialData: () => seed()?.data,
    initialDataUpdatedAt: () => seed()?.updatedAt,
  });
  return {
    data: query.data ?? null,
    isCurrent: query.data !== undefined && !query.isPlaceholderData,
    query,
  };
}
