import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { changePages } from '../change-pages';

type Page = { names: readonly string[]; next: number | null };

const KEY = ['names'];
/** Each request, and how to answer it. */
let asked: { from: number; answer: (page: Page) => void; fail: () => void }[] = [];
const pageOf = (names: string[], next: number | null = null): Page => ({ names, next });
const withoutSam = (page: Page): Page => ({ ...page, names: page.names.filter((name) => name !== 'Sam') });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

let client = new QueryClient();
const watch = () =>
  new InfiniteQueryObserver(client, {
    queryKey: KEY,
    queryFn: ({ pageParam }) =>
      new Promise<Page>((answer, reject) =>
        asked.push({ from: pageParam, answer, fail: () => reject(new Error('offline')) }),
      ),
    initialPageParam: 0,
    getNextPageParam: ({ next }: Page) => next,
  });
let list = watch();
let close = () => {};
const names = () => list.getCurrentResult().data?.pages.map((page) => page.names.join(' '));

beforeEach(async () => {
  asked = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  list = watch();
  close = list.subscribe(() => {});
  asked[0]!.answer(pageOf(['Sam', 'Robin'], 1));
  await settled();
});
afterEach(() => close());

it('changes what is on screen, and asks for nothing', async () => {
  changePages(client, KEY, withoutSam);
  await settled();
  expect([names(), asked.length]).toEqual([['Robin'], 1]);
});

it('asks for the next page again when it was on its way', async () => {
  void list.fetchNextPage();
  changePages(client, KEY, withoutSam);
  asked[1]!.answer(pageOf(['Kai']));
  await settled();
  expect([names(), list.getCurrentResult().isFetchingNextPage]).toEqual([['Robin'], true]);
  asked[2]!.answer(pageOf(['Kai', 'Alex']));
  await settled();
  expect(names()).toEqual(['Robin', 'Kai Alex']);
  expect(asked.map(({ from }) => from)).toEqual([0, 1, 1]);
});

it('asks for a reload again, and whoever waits for it gets the new one', async () => {
  const reloaded = vi.fn();
  void client.invalidateQueries({ queryKey: KEY }).then(() => reloaded(names()));
  changePages(client, KEY, withoutSam);
  asked[1]!.answer(pageOf(['Sam', 'Robin'], 1));
  await settled();
  expect([names(), reloaded.mock.calls.length]).toEqual([['Robin'], 0]);
  asked[2]!.answer(pageOf(['Robin', 'Alex'], 1));
  await settled();
  expect(reloaded).toHaveBeenCalledExactlyOnceWith(['Robin Alex']);
  expect(asked.map(({ from }) => from)).toEqual([0, 0, 0]);
});

it('leaves it to the list to say that it did not load', async () => {
  void list.fetchNextPage();
  changePages(client, KEY, withoutSam);
  asked[2]!.fail();
  await settled();
  expect([names(), list.getCurrentResult().isFetchNextPageError]).toEqual([['Robin'], true]);
});

it('asks for nothing once the page is closed', async () => {
  void list.fetchNextPage();
  close();
  changePages(client, KEY, withoutSam);
  await settled();
  expect(asked).toHaveLength(2);
});
