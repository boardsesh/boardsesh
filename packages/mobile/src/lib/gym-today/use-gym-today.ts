import { useQuery } from '@tanstack/react-query';
import { GET_GYM_TODAY, type GetGymTodayQueryResponse } from '@boardsesh/graphql/operations/gym-today';
import { getHttpClient } from '../graphql/client';
import { gymTodayQueryKey } from '../graphql/query-keys';

export type GymToday = GetGymTodayQueryResponse['gymToday'];

const GYM_TODAY_STALE_MS = 5 * 60 * 1000;

type GymTodayOptions = {
  enabled: boolean;
  /** In the key: whose names the answer has depends on who asks. */
  viewerId: string | null;
};

/** Who climbed at the gym in the last 24 hours. Null while it loads and after an error. */
export function useGymToday(gymUuid: string, { enabled, viewerId }: GymTodayOptions) {
  const { data, isLoading } = useQuery({
    queryKey: gymTodayQueryKey(gymUuid, viewerId),
    queryFn: async () => (await getHttpClient().request<GetGymTodayQueryResponse>(GET_GYM_TODAY, { gymUuid })).gymToday,
    enabled,
    staleTime: GYM_TODAY_STALE_MS,
    retry: 1,
  });
  return { today: data ?? null, settled: !isLoading };
}
