import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  GET_GYM_COMPS,
  type CompSummary,
  type GetGymCompsQueryResponse,
  type GetGymCompsQueryVariables,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../graphql/client';
import { gymCompsQueryKey } from './comp-query-keys';
import { orderGymComps } from './comp-summaries';

/** `gymComps` is limited to 60 reads a minute per connection; a minute's staleness is plenty. */
const GYM_COMPS_STALE_TIME_MS = 60 * 1000;

export async function fetchGymComps(gymUuid: string): Promise<CompSummary[]> {
  const variables: GetGymCompsQueryVariables = { gymUuid };
  const response = await getHttpClient().request<GetGymCompsQueryResponse>(GET_GYM_COMPS, variables);
  return response.gymComps;
}

/**
 * A gym's comps in the gym page's order (`orderGymComps`). The server decides
 * who sees what: hosts get drafts, everyone else scheduled, live and finished
 * comps on boards they can read. Pass `enabled: false` while the flag is off.
 */
export function useGymComps(gymUuid: string | null | undefined, options: { enabled: boolean }) {
  const query = useQuery({
    queryKey: gymCompsQueryKey(gymUuid),
    queryFn: () => fetchGymComps(gymUuid as string),
    enabled: options.enabled && Boolean(gymUuid),
    staleTime: GYM_COMPS_STALE_TIME_MS,
  });
  const comps = useMemo(() => (query.data ? orderGymComps(query.data) : []), [query.data]);
  return {
    comps,
    /** True until the first answer (or error) for an enabled query. */
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}
