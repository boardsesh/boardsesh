import { useCallback, useEffect, useMemo } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import {
  climbVideoPostingStops,
  resolveClimbVideoReports,
  setClimbVideoPosting,
  type ClimbVideoDecision,
  type ClimbVideoPostingStop,
} from '../video-post/climb-video-report-requests';
import type { ClimbVideoReportReason } from '../video-post/climb-video-requests';
import { refreshVideoLists } from '../climb-videos/video-lists';
import { reportHandledError } from '../error-reporting';
import {
  forgetReviewLinks,
  loadReviewPage,
  reviewTrouble,
  type ReviewItem,
  type ReviewPage,
  type ReviewTrouble,
} from './review-queue';

const QUEUE = 'climbVideoReports';
const STOPS = 'climbVideoPostingStops';
/** As many as the server gives at once. */
const MOST_STOPS = 100;

/** The queue, longest waiting first, a page at a time. Nothing of it is kept once the page is closed. */
export function useVideoReviewQueue(isAllowed: boolean) {
  const generation = useAuthGeneration();
  const queue = useInfiniteQuery({
    queryKey: [QUEUE, generation],
    queryFn: ({ pageParam }) => loadReviewPage(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    enabled: isAllowed,
    gcTime: 0,
    staleTime: 0,
  });
  useEffect(() => forgetReviewLinks, [generation]);
  const { data } = queue;
  const items = useMemo(() => {
    const byId = new Map((data?.pages ?? []).flatMap((page) => page.items.map((item) => [item.video.id, item])));
    return [...byId.values()];
  }, [data]);
  return { ...queue, items };
}

/** The climbers who can't post, latest first. */
export function usePostingStops(isAllowed: boolean) {
  const generation = useAuthGeneration();
  return useQuery({
    queryKey: [STOPS, generation],
    queryFn: () => climbVideoPostingStops(MOST_STOPS, 0),
    enabled: isAllowed,
    gcTime: 0,
    staleTime: 0,
  });
}

/** What an admin can do. Both resolve why it did not work, or null. */
export function useVideoDecisions() {
  const client = useQueryClient();
  const change = useCallback(
    (next: (items: readonly ReviewItem[]) => readonly ReviewItem[]) =>
      client.setQueriesData<InfiniteData<ReviewPage>>(
        { queryKey: [QUEUE] },
        (data) => data && { ...data, pages: data.pages.map((page) => ({ ...page, items: next(page.items) })) },
      ),
    [client],
  );

  const decide = useCallback(
    async (
      { video: { id }, revision }: ReviewItem,
      decision: ClimbVideoDecision,
      reason: ClimbVideoReportReason | null,
    ): Promise<ReviewTrouble | null> => {
      try {
        await resolveClimbVideoReports(id, decision, revision, reason);
      } catch (error) {
        const trouble = reviewTrouble(error);
        if (trouble === 'changed') {
          await client.invalidateQueries({ queryKey: [QUEUE] });
          return trouble;
        }
        if (trouble === 'failed') {
          reportHandledError(error, { tags: { source: 'climb-video', op: 'review' } });
          return trouble;
        }
        change((items) => items.filter(({ video }) => video.id !== id));
        return trouble;
      }
      change((items) => items.filter(({ video }) => video.id !== id));
      refreshVideoLists(client);
      return null;
    },
    [client, change],
  );

  const setPosting = useCallback(
    async (climber: ClimbVideoPostingStop['climber'], allowed: boolean): Promise<ReviewTrouble | null> => {
      try {
        await setClimbVideoPosting(climber.id, allowed);
      } catch (error) {
        reportHandledError(error, { tags: { source: 'climb-video', op: 'set-posting' } });
        return 'failed';
      }
      change((items) =>
        items.map((item) => (item.video.climber.id === climber.id ? { ...item, postingStopped: !allowed } : item)),
      );
      client.setQueriesData<readonly ClimbVideoPostingStop[]>({ queryKey: [STOPS] }, (stops) => {
        const others = stops?.filter((stop) => stop.climber.id !== climber.id);
        return others && (allowed ? others : [{ climber, stoppedAt: new Date().toISOString() }, ...others]);
      });
      return null;
    },
    [client, change],
  );
  return { decide, setPosting };
}
