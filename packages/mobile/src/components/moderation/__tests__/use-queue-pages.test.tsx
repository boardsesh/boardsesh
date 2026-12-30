// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { focusManager, onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// How the pages turn is in climber-reports-screen.test.tsx.

vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../use-queue-placard', () => ({ useQueuePlacard: () => null, QueueLoading: () => null }));

import { useReviewQueue, type ReviewQueue } from '../../../lib/moderation/use-review-queue';
import { useQueuePages } from '../use-queue-pages';
import { onItsWay, pageOf, settled } from './queue-on-screen';

type Item = { id: string; reports: []; waitingReports: number; upTo: string };
const load = vi.fn();
const PARTS = {
  name: 'aQueue',
  load,
  keyOf: ({ id }: { id: string }) => id,
  changedCode: 'CHANGED',
  source: 'test',
};
const QUEUE: ReviewQueue<Item> = PARTS;
const PAGE = pageOf<Item>([{ id: 'one', reports: [], waitingReports: 1, upTo: '1' }]);

async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useQueuePages(useReviewQueue(QUEUE, true)), { wrapper });
  await settled();
  const pull = async () => {
    act(() => result.current.onRefresh());
    await settled();
  };
  return { pull, isRefreshing: () => result.current.isRefreshing };
}
const appIs = (isInFront: boolean) => act(() => focusManager.setFocused(isInFront));

beforeEach(() => {
  load.mockReset();
  load.mockResolvedValue(PAGE);
});
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

describe('the spinner over a queue', () => {
  it('is there from a pull until the pages are in', async () => {
    const { pull, isRefreshing } = await open();
    const again = onItsWay<typeof PAGE>();
    load.mockReturnValueOnce(again.answer);
    await pull();
    expect([load.mock.calls.length, isRefreshing()]).toEqual([2, true]);
    await again.arrive(PAGE);
    expect(isRefreshing()).toBe(false);
  });

  it('is not there when they come back from the video that a link is to', async () => {
    const { isRefreshing } = await open();
    const again = onItsWay<typeof PAGE>();
    load.mockReturnValueOnce(again.answer);
    appIs(false);
    appIs(true);
    await settled();
    // It is asked for again all the same.
    expect([load.mock.calls.length, isRefreshing()]).toEqual([2, false]);
    await again.arrive(PAGE);
  });

  it('does not turn while there is no connection', async () => {
    const { pull, isRefreshing } = await open();
    onlineManager.setOnline(false);
    await pull();
    expect([load.mock.calls.length, isRefreshing()]).toEqual([1, false]);
    act(() => onlineManager.setOnline(true));
    await settled();
    expect([load.mock.calls.length, isRefreshing()]).toEqual([2, false]);
  });

  it('leaves it to the page when nothing has loaded yet', async () => {
    load.mockRejectedValueOnce(new Error('broken'));
    const { pull, isRefreshing } = await open();
    load.mockReturnValueOnce(onItsWay().answer);
    await pull();
    expect([load.mock.calls.length, isRefreshing()]).toEqual([2, false]);
  });
});

it('makes a queue whose cards have no `upTo` say that one answer goes for all', () => {
  type Card = Omit<Item, 'upTo'>;
  // @ts-expect-error Without `answersAll` this doesn't compile.
  const forgot: ReviewQueue<Card> = PARTS;
  const said: ReviewQueue<Card> = { ...PARTS, answersAll: true };
  expect([forgot.answersAll, said.answersAll]).toEqual([undefined, true]);
});
