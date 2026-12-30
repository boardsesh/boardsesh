import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useInfiniteQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { reportHandledError } from '../error-reporting';
import { PROFILE_ADMIN_FLAG_QUERY_KEY } from '../graphql/query-keys';
import { changePages } from './change-pages';

const PAGE_SIZE = 20;

type QueuePage<Item> = { items: readonly Item[]; nextCursor: string | null };
type QueueData<Item> = InfiniteData<QueuePage<Item>>;

/** Something with reports that wait for an admin. */
type Reported = {
  reports: readonly { outcome: unknown }[];
  waitingReports: number;
  /** The last report the card shows that waits: the answer goes for the ones up to it. Else see `answersAll`. */
  upTo?: string;
};

/**
 * What sets one queue apart from another. A constant next to its hook, not made anew on each render. A queue whose
 * cards have no `upTo` has to say `answersAll`, so none can leave `upTo` out by accident.
 */
export type ReviewQueue<Item extends Reported> = {
  /** Of the query. */
  name: string;
  load: (limit: number, cursor: string | null) => Promise<QueuePage<Item>>;
  /** What the reports are about. Never something that is another one after an answer. */
  keyOf: (item: Item) => string;
  /** What the server says when another admin was first. */
  changedCode: string;
  /** For the error reports. */
  source: string;
  /** One answer goes for every report that waits, also the ones this admin has not seen. */
  answersAll?: true;
} & (Item extends { upTo: string } ? { answersAll?: never } : { answersAll: true });

const itemsOf = <Item>(data: QueueData<Item> | undefined) => (data?.pages ?? []).flatMap(({ items }) => items);

/**
 * Somebody can lose their admin rights while the page is open, and the server says so in words, without a code. So
 * anything that fails asks who they are again, and the page closes itself when they are no admin.
 */
const askWhoTheyAre = (client: QueryClient) =>
  void client.invalidateQueries({ queryKey: PROFILE_ADMIN_FLAG_QUERY_KEY });

/** The queue, longest waiting first, a page at a time. Nothing of it is kept once the page is closed. */
export function useReviewQueue<Item extends Reported>({ name, load, keyOf }: ReviewQueue<Item>, isAllowed: boolean) {
  const client = useQueryClient();
  const generation = useAuthGeneration();
  const queue = useInfiniteQuery({
    queryKey: [name, generation],
    queryFn: ({ pageParam }) => load(PAGE_SIZE, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    enabled: isAllowed,
    gcTime: 0,
    staleTime: 0,
  });
  const { data, isError } = queue;
  useEffect(() => {
    if (isError) {
      askWhoTheyAre(client);
    }
  }, [isError, client]);
  // What was answered can be reported again before the next page comes in.
  const items = useMemo(() => [...new Map(itemsOf(data).map((item) => [keyOf(item), item])).values()], [data, keyOf]);
  return { ...queue, items };
}

/**
 * `changed`: there is something on the card that they have not read. Another admin was first and new
 * reports came in, or more wait than the ones they answered.
 * `gone`: nothing was saved, and no card is left on the pages that are loaded to say so. Another admin was
 * first, or it is gone itself. New reports put it at the end of the queue, so it can still turn up.
 * `unsure`: as `gone`, after a try that got no answer. That one can have been saved.
 */
export type AnswerTrouble = 'changed' | 'gone' | 'unsure' | 'failed';

/** Whether more waits, as far as the app knows, than what this admin saw when they decided. */
const isMoreWaiting = (seen: Reported, now: Reported) =>
  now.upTo !== seen.upTo || now.waitingReports > now.reports.filter(({ outcome }) => outcome === null).length;

/** Answers the reports on a card, and changes what else is on the cards. */
export function useQueueAnswers<Item extends Reported>({
  name,
  keyOf,
  changedCode,
  source,
  answersAll,
}: ReviewQueue<Item>) {
  const client = useQueryClient();
  const change = useCallback(
    (next: (items: readonly Item[]) => readonly Item[]) =>
      changePages<QueuePage<Item>>(client, [name], (page) => ({ ...page, items: next(page.items) })),
    [client, name],
  );
  /** What a try failed for, while the page is open. It can have been saved, with only the answer lost. */
  const failed = useRef(new Set<string>());

  /**
   * `send` saves the decision. Resolves what there is to say about it, or null. `isSettled` is for one that
   * leaves nothing waiting on some cards, not even what came in since: those go without another look.
   */
  const answer = useCallback(
    async (
      seen: Item,
      send: () => Promise<unknown>,
      isSettled?: (item: Item) => boolean,
    ): Promise<AnswerTrouble | null> => {
      const key = keyOf(seen);
      const find = () =>
        client
          .getQueriesData<QueueData<Item>>({ queryKey: [name] })
          .flatMap(([, data]) => itemsOf(data))
          .find((item) => keyOf(item) === key);
      const readAgain = () => client.invalidateQueries({ queryKey: [name] });
      try {
        await send();
      } catch (error) {
        if (hasGraphqlErrorCode(error, changedCode)) {
          await readAgain();
          if (find()) {
            return 'changed';
          }
          return failed.current.has(key) ? 'unsure' : 'gone';
        }
        failed.current.add(key);
        askWhoTheyAre(client);
        reportHandledError(error, { tags: { source, op: 'review' } });
        return 'failed';
      }
      if (isSettled) {
        change((items) => items.filter((item) => !isSettled(item)));
        return null;
      }
      const now = find();
      if (!answersAll && now && isMoreWaiting(seen, now)) {
        await readAgain();
        return find() ? 'changed' : null;
      }
      change((items) => items.filter((item) => keyOf(item) !== key));
      return null;
    },
    [client, change, name, keyOf, changedCode, source, answersAll],
  );
  return { answer, change };
}
