import { useCallback, useMemo, useRef } from 'react';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { reportHandledError } from '../error-reporting';
import { withoutRequest } from '../graphql/without-request';
import { changePages } from '../moderation/change-pages';
import {
  climberReports,
  resolveClimberReports,
  type ClimberReportDecision,
  type ClimberReviewItem,
  type ClimberReviewPage,
} from '../user-reports/climber-report-requests';
import { useVideoDecisions } from '../video-review/use-video-review';

const QUEUE = 'climberReports';
const PAGE_SIZE = 20;

type QueueData = InfiniteData<ClimberReviewPage>;

const itemsOf = (data: QueueData | undefined) => (data?.pages ?? []).flatMap(({ items }) => items);

/** The queue, longest waiting first, a page at a time. Nothing of it is kept once the page is closed. */
export function useClimberReviewQueue(isAllowed: boolean) {
  const generation = useAuthGeneration();
  const queue = useInfiniteQuery({
    queryKey: [QUEUE, generation],
    queryFn: ({ pageParam }) => climberReports(PAGE_SIZE, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    enabled: isAllowed,
    gcTime: 0,
    staleTime: 0,
  });
  const { data } = queue;
  // Somebody whose reports were answered can be reported again before the next page comes in.
  const items = useMemo(() => [...new Map(itemsOf(data).map((item) => [item.climber.id, item])).values()], [data]);
  return { ...queue, items };
}

/**
 * `changed`: there is something on the card that they have not read. Another admin was first and new
 * reports came in, or more wait than the ones they answered.
 * `gone`: nothing was saved, and no card is left on the pages that are loaded to say so. Another admin was
 * first, or the account is gone. New reports put a climber at the end of the queue, so they can still turn up.
 * `unsure`: as `gone`, after a try that got no answer. That one can have been saved.
 */
export type ClimberReviewTrouble = 'changed' | 'gone' | 'unsure' | 'failed';

/** Whether more waits, as far as the app knows, than what this admin saw when they decided. */
const isMoreWaiting = (seen: ClimberReviewItem, now: ClimberReviewItem) =>
  now.upTo !== seen.upTo || now.waitingReports > now.reports.filter(({ outcome }) => outcome === null).length;

/** What an admin can do. Both resolve what there is to say about it, or null. */
export function useClimberDecisions() {
  const client = useQueryClient();
  const { setPosting: setVideoPosting } = useVideoDecisions();
  const change = useCallback(
    (next: (items: readonly ClimberReviewItem[]) => readonly ClimberReviewItem[]) =>
      changePages<ClimberReviewPage>(client, [QUEUE], (page) => ({ ...page, items: next(page.items) })),
    [client],
  );
  /** Who a try failed for, while the page is open. It can have been saved, with only the answer lost. */
  const failed = useRef(new Set<string>());

  const decide = useCallback(
    async (
      seen: ClimberReviewItem,
      decision: ClimberReportDecision,
      note: string | null,
    ): Promise<ClimberReviewTrouble | null> => {
      const { id } = seen.climber;
      const find = () =>
        client
          .getQueriesData<QueueData>({ queryKey: [QUEUE] })
          .flatMap(([, data]) => itemsOf(data))
          .find(({ climber }) => climber.id === id);
      const readAgain = () => client.invalidateQueries({ queryKey: [QUEUE] });
      try {
        await resolveClimberReports(id, decision, seen.upTo, note);
      } catch (error) {
        if (hasGraphqlErrorCode(error, 'CLIMBER_REPORTS_CHANGED')) {
          await readAgain();
          if (find()) {
            return 'changed';
          }
          return failed.current.has(id) ? 'unsure' : 'gone';
        }
        failed.current.add(id);
        reportHandledError(withoutRequest(error), { tags: { source: 'climber-report', op: 'review' } });
        return 'failed';
      }
      const now = find();
      if (now && isMoreWaiting(seen, now)) {
        await readAgain();
        return find() ? 'changed' : null;
      }
      change((items) => items.filter(({ climber }) => climber.id !== id));
      return null;
    },
    [client, change],
  );

  const setPosting = useCallback(
    async (climber: ClimberReviewItem['climber'], allowed: boolean) => {
      const trouble = await setVideoPosting(climber, allowed);
      if (trouble === null) {
        change((items) =>
          items.map((item) => (item.climber.id === climber.id ? { ...item, postingStopped: !allowed } : item)),
        );
      }
      return trouble;
    },
    [setVideoPosting, change],
  );
  return { decide, setPosting };
}
