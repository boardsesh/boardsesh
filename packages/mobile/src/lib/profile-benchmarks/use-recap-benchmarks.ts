import {
  GET_PROFILE_BENCHMARKS,
  type GetProfileBenchmarksQueryResponse,
  type GetProfileBenchmarksVariables,
  type ProfileBenchmarksData,
} from '@boardsesh/graphql/operations';
import { monthOfDate, type ProfileSummary } from '@boardsesh/profile-stats';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { getHttpClient } from '../graphql/client';
import type { ProfileScopeRequest } from '../profile-scope-store';
import { profileSummaryTimeZone } from '../profile-summary/use-profile-summary';
import {
  PROFILE_BENCHMARKS_QUERY_KEY,
  profileBenchmarksVariables,
  type BenchmarkPeriodRequest,
  type BenchmarkScopeRequest,
} from './use-profile-benchmarks';

/**
 * How long a recap whose summary is ready waits for its benchmarks before it plays without that
 * page. The player never holds a page for its art: whatever the summary does not carry is left out
 * and the words play alone. The benchmarks page gets one short allowance on top, because it comes
 * from a second request: the summary usually opens from the cache, the benchmarks never do. A
 * second keeps the tap-to-story wait under the point where it stops feeling immediate, and covers a
 * normal round trip; a slow or cold read loses the page, never the story.
 */
export const RECAP_BENCHMARKS_WAIT_MS = 1000;

export function recapBenchmarksQueryKey(
  userId: string,
  scope: BenchmarkScopeRequest,
  period: BenchmarkPeriodRequest | null,
  timeZone: string,
) {
  return [
    PROFILE_BENCHMARKS_QUERY_KEY,
    userId,
    'recap',
    scope.boardType,
    scope.layoutId,
    period && 'month' in period ? period.month : null,
    period && 'year' in period ? period.year : null,
    timeZone,
  ] as const;
}

/**
 * The period a story's benchmarks are asked for: the year it plays, else the month its recap tells.
 * The month is known before the summary answers when the Profile shows a month (the one it names,
 * or the current one), so both requests start together; any other scope waits for the summary's
 * recap month. Null while it is not known.
 */
export function recapBenchmarkPeriod({
  year,
  scope,
  summary,
  deviceToday,
}: {
  year: number | null;
  scope: ProfileScopeRequest;
  /** The summary once it answers the scope asked for, else null. */
  summary: ProfileSummary | null;
  deviceToday: string;
}): BenchmarkPeriodRequest | null {
  if (year !== null) {
    return { year };
  }
  if (summary) {
    return summary.recap ? { month: summary.recap.month } : null;
  }
  return scope.period === 'month' ? { month: scope.month ?? monthOfDate(deviceToday) } : null;
}

export type RecapBenchmarksResult = {
  /** This story's answer: null while it loads, when it failed, or when an older server refused the query. */
  data: ProfileBenchmarksData | null;
  /** The request answered or failed: the story need not wait for it any longer. */
  settled: boolean;
};

/**
 * One `profileBenchmarks` read with the story's month or year, for its benchmarks page. Not kept
 * across launches. A failure is not retried: it means no page, and a retry would only be waited on.
 * docs/data/benchmark-completion.md.
 */
export function useRecapBenchmarks({
  userId,
  scope,
  period,
  enabled,
}: {
  userId: string | undefined;
  scope: BenchmarkScopeRequest;
  period: BenchmarkPeriodRequest | null;
  enabled: boolean;
}): RecapBenchmarksResult {
  const timeZone = profileSummaryTimeZone();
  const query = useQuery({
    queryKey: recapBenchmarksQueryKey(userId ?? '', scope, period, timeZone),
    queryFn: async () => {
      if (!userId || !period) {
        throw new Error('Cannot load recap benchmarks without a user id and a period.');
      }
      const response = await getHttpClient().request<GetProfileBenchmarksQueryResponse, GetProfileBenchmarksVariables>(
        GET_PROFILE_BENCHMARKS,
        profileBenchmarksVariables(userId, scope, null, timeZone, period),
      );
      return response.profileBenchmarks;
    },
    enabled: enabled && !!userId && period !== null,
    retry: false,
  });
  return { data: query.data ?? null, settled: query.isSuccess || query.isError };
}

/**
 * True once `waiting` has held for `ms`. The recap waits once: after the allowance runs out it
 * stays run out for the mount, and the story it then opens is kept whatever lands later.
 */
export function useWaitElapsed(waiting: boolean, ms: number): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!waiting) {
      return undefined;
    }
    const timer = setTimeout(() => setElapsed(true), ms);
    return () => clearTimeout(timer);
  }, [waiting, ms]);
  return waiting && elapsed;
}
