import { useCallback, useEffect, useMemo } from 'react';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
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
const STOPS_AT_ONCE = 25;

/** `isFull`: there can be more after it. Not read from the length, which changes with what the admin does. */
type StopsPage = { stops: readonly ClimbVideoPostingStop[]; isFull: boolean };
type StopsData = InfiniteData<StopsPage, number>;

async function loadStops(offset: number): Promise<StopsPage> {
  const stops = await climbVideoPostingStops(STOPS_AT_ONCE, offset);
  return { stops, isFull: stops.length === STOPS_AT_ONCE };
}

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

/** The climbers who can't post, latest first, a page at a time. */
export function usePostingStops(isAllowed: boolean) {
  const generation = useAuthGeneration();
  const query = useInfiniteQuery({
    queryKey: [STOPS, generation],
    queryFn: ({ pageParam }) => loadStops(pageParam),
    initialPageParam: 0,
    // As many as are here now. Whoever was let back in is off the server's list too.
    getNextPageParam: ({ isFull }, pages) => (isFull ? pages.reduce((sum, { stops }) => sum + stops.length, 0) : null),
    enabled: isAllowed,
    gcTime: 0,
    staleTime: 0,
  });
  const { data } = query;
  const stops = useMemo(() => {
    // Another admin can have stopped somebody since the page before, and then its last one comes again.
    const byId = new Map((data?.pages ?? []).flatMap((page) => page.stops.map((stop) => [stop.climber.id, stop])));
    return [...byId.values()];
  }, [data]);
  return { ...query, stops };
}

/** Takes the climber off, and puts them on top when they are stopped. */
const withPosting =
  (climber: ClimbVideoPostingStop['climber'], allowed: boolean) =>
  (data: StopsData | undefined): StopsData | undefined =>
    data && {
      ...data,
      pages: data.pages.map((page, index) => {
        const others = page.stops.filter((stop) => stop.climber.id !== climber.id);
        const isTop = index === 0 && !allowed;
        return { ...page, stops: isTop ? [{ climber, stoppedAt: new Date().toISOString() }, ...others] : others };
      }),
    };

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
      client.setQueriesData<StopsData>({ queryKey: [STOPS] }, withPosting(climber, allowed));
      return null;
    },
    [client, change],
  );
  return { decide, setPosting };
}
