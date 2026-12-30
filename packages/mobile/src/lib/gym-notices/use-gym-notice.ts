import { useQuery, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { GYM_NOTICE_QUERY_KEY, gymNoticeQueryKey, gymPageNoticeQueryKey } from '../graphql/query-keys';
import { gymNotice, gymPageNotice, type GymNotice } from './gym-notice-requests';

const GYM_NOTICE_STALE_MS = 5 * 60 * 1000;

export type GymNoticeAnswer = { notice: GymNotice | null };

type NoticeOptions = {
  enabled: boolean;
  /** In the key: a report, a block and staff rights change the answer. */
  viewerId: string | null;
};

/**
 * The gym's notice for Home. None as well while it loads and after an error, which is what a server without
 * notices answers. `settled`: the answer is in, or won't come.
 */
export function useGymNotice(gymUuid: string, { enabled, viewerId }: NoticeOptions) {
  const { data, isLoading } = useQuery({
    queryKey: gymNoticeQueryKey(gymUuid, viewerId),
    queryFn: async (): Promise<GymNoticeAnswer> => ({ notice: await gymNotice(gymUuid) }),
    enabled,
    staleTime: GYM_NOTICE_STALE_MS,
    retry: 1,
  });
  return { notice: data?.notice ?? null, settled: !isLoading };
}

/** The gym's notice for its page and for the composer, with whether they can post one. */
export const useGymPageNotice = (gymUuid: string, { enabled, viewerId }: NoticeOptions) =>
  useQuery({
    queryKey: gymPageNoticeQueryKey(gymUuid, viewerId),
    queryFn: () => gymPageNotice(gymUuid),
    enabled,
    staleTime: GYM_NOTICE_STALE_MS,
    retry: 1,
  });

/** Everything that shows a notice asks again. */
export const refreshGymNotices = (client: Pick<QueryClient, 'invalidateQueries'>): Promise<void> =>
  client.invalidateQueries({ queryKey: GYM_NOTICE_QUERY_KEY });

/** Takes one notice off every screen. Returns what puts it back, unless something newer came in. */
export function takeOutGymNotice(client: QueryClient, noticeUuid: string): () => void {
  // A read on its way would bring it back.
  void client.cancelQueries({ queryKey: GYM_NOTICE_QUERY_KEY });
  const taken: [QueryKey, GymNoticeAnswer][] = [];
  for (const [key, answer] of client.getQueriesData<GymNoticeAnswer>({ queryKey: GYM_NOTICE_QUERY_KEY })) {
    if (answer?.notice?.uuid === noticeUuid) {
      taken.push([key, answer]);
      client.setQueryData<GymNoticeAnswer>(key, { ...answer, notice: null });
    }
  }
  return () => {
    for (const [key, answer] of taken) {
      client.setQueryData<GymNoticeAnswer>(key, (now) => (now?.notice === null ? answer : now));
    }
  };
}
