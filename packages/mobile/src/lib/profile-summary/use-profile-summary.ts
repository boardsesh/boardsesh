import {
  GET_PROFILE_SUMMARY,
  type GetProfileSummaryQueryResponse,
  type GetProfileSummaryVariables,
  type ProfileSummaryData,
  type ProfileSummaryInput,
} from '@boardsesh/graphql/operations';
import type { ProfileSummary } from '@boardsesh/profile-stats';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { TopSendCardItem } from '../../components/profile/TopSendsShelf';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { nowMs } from '../clock';
import { getDeviceTimezone } from '../device-timezone';
import { getHttpClient } from '../graphql/client';
import { isDefaultProfileScope, type ProfileScopeMode, type ProfileScopeRequest } from '../profile-scope-store';
import {
  hasImportedTicksOf,
  toProfileSummary,
  toRecapTopSendCard,
  toTopSendCards,
  toYearRecapTopSendCards,
} from './adapter';
import { readCachedProfileSummary, writeCachedProfileSummary } from './cache';

export const PROFILE_SUMMARY_QUERY_KEY = 'profileSummary';

/** One cache entry per account, asked-for scope and zone: the zone decides which month a late send lands in. */
export function profileSummaryQueryKey(userId: string, scope: ProfileScopeRequest, timeZone: string) {
  return [
    PROFILE_SUMMARY_QUERY_KEY,
    userId,
    scope.period,
    scope.month,
    scope.year,
    scope.boardType,
    scope.layoutId,
    timeZone,
  ] as const;
}

/** The request for one scope. A null field is left out, which the server reads as its default. */
export function profileSummaryVariables(
  userId: string,
  scope: ProfileScopeRequest,
  timeZone: string,
): GetProfileSummaryVariables {
  const input: ProfileSummaryInput = { period: scope.period, timeZone };
  if (scope.period === 'month' && scope.month !== null) {
    input.month = scope.month;
  }
  if (scope.period === 'year' && scope.year !== null) {
    input.year = scope.year;
  }
  if (scope.boardType !== null) {
    input.boardType = scope.boardType;
    if (scope.layoutId !== null) {
      input.layoutId = scope.layoutId;
    }
  }
  return { userId, input };
}

/** The zone the summary is read in. iOS GMT already reads as UTC; nothing known reads as UTC too. */
export function profileSummaryTimeZone(): string {
  return getDeviceTimezone() ?? 'UTC';
}

export type UseProfileSummaryInput = {
  /** Whose profile. Undefined while the signed-in account resolves. */
  userId: string | undefined;
  scope: ProfileScopeRequest;
  /** `self` only for the signed-in climber's own profile: the only one kept offline. */
  mode: ProfileScopeMode;
  enabled?: boolean;
};

export type ProfileSummaryResult = {
  /** The summary on screen: this scope's, or the previous scope's while this one loads. */
  summary: ProfileSummary | null;
  topSends: TopSendCardItem[];
  /** The recap's top climb with its board art, for the recap story. */
  recapTopSend: TopSendCardItem | null;
  /** The year recap's top climbs with their board art, for the year story. Empty without one. */
  yearRecapTopSends: TopSendCardItem[];
  /**
   * Owner only: whether any tick in the whole logbook was imported. The server answers for the
   * account, not the scope, so a stand-in from the scope before still counts. Null while unknown
   * or on someone else's profile.
   */
  hasImportedTicks: boolean | null;
  /** True when `summary` answers the scope asked for, not a placeholder from the one before. */
  isCurrent: boolean;
  timeZone: string;
  query: UseQueryResult<ProfileSummaryData>;
};

/**
 * The Profile summary for one asked-for scope. The resolved scope (a month with
 * no sends can fall back to all time) is read from the answer and never fed
 * back into the request, so an answer can never trigger another request.
 *
 * Only the signed-in climber's own default scope (this month, every board) is
 * kept across launches; see `./cache`.
 */
export function useProfileSummary({
  userId,
  scope,
  mode,
  enabled = true,
}: UseProfileSummaryInput): ProfileSummaryResult {
  const timeZone = profileSummaryTimeZone();
  const persist = mode === 'self' && isDefaultProfileScope(scope);
  // Read once per mount and account; the query ignores it once it holds an answer.
  const cached = useMemo(
    () => (persist && userId ? readCachedProfileSummary({ userId, timeZone, now: nowMs() }) : null),
    [persist, userId, timeZone],
  );

  const query = useQuery({
    queryKey: profileSummaryQueryKey(userId ?? '', scope, timeZone),
    queryFn: async () => {
      if (!userId) {
        throw new Error('Cannot load a profile summary without a user id.');
      }
      const generation = captureAuthCredentialGeneration();
      const variables = profileSummaryVariables(userId, scope, timeZone);
      const response = await getHttpClient().request<GetProfileSummaryQueryResponse, GetProfileSummaryVariables>(
        GET_PROFILE_SUMMARY,
        variables,
      );
      // An answer that lands after a sign-out or account switch is not kept.
      if (persist && isAuthCredentialGenerationCurrent(generation)) {
        writeCachedProfileSummary({ userId, timeZone, data: response.profileSummary, now: nowMs() });
      }
      return response.profileSummary;
    },
    enabled: enabled && !!userId,
    // The previous scope's numbers stand in while this one loads, but never another climber's:
    // the Profile tab stays mounted across an account switch.
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === (userId ?? '') ? previousData : undefined,
    initialData: cached?.data,
    initialDataUpdatedAt: cached?.savedAt,
  });

  const { data, isPlaceholderData } = query;
  const perspective = mode;
  const derived = useMemo(
    () =>
      data
        ? {
            summary: toProfileSummary(data, perspective),
            topSends: toTopSendCards(data),
            recapTopSend: toRecapTopSendCard(data),
            yearRecapTopSends: toYearRecapTopSendCards(data),
            imported: hasImportedTicksOf(data),
          }
        : null,
    [data, perspective],
  );

  return {
    summary: derived?.summary ?? null,
    topSends: derived?.topSends ?? EMPTY_TOP_SENDS,
    recapTopSend: derived?.recapTopSend ?? null,
    yearRecapTopSends: derived?.yearRecapTopSends ?? EMPTY_TOP_SENDS,
    // The placeholder is never another account's (see placeholderData), and the answer is the
    // account's, so the import hint stays put instead of blinking out on every scope pick.
    hasImportedTicks: derived?.imported ?? null,
    isCurrent: data !== undefined && !isPlaceholderData,
    timeZone,
    query,
  };
}

const EMPTY_TOP_SENDS: TopSendCardItem[] = [];
