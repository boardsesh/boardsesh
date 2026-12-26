/** Reads of a thread: long ones, several at once, and what the climber changes while one is on its way. */
import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { act, renderHook } from '@testing-library/react';
import type { Comment, SortMode } from '@boardsesh/shared-schema';
import type { GetCommentsQueryVariables } from '@boardsesh/graphql/operations';
import { comment, readPartOf } from '@/app/__test-helpers__/comment-thread-fixture';
import { PAGE_SIZE, REPLY_PAGE_SIZE, readFromTop, useCommentPages } from '../comment-reads';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request }) }));

let held: Comment[];
const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => comment(`${index}`, `Comment ${index}`));
const uuidsOf = (rows: Comment[]) => rows.map((row) => row.uuid);
const readPart = vi.fn(async (offset: number, limit: number) => readPartOf(held, offset, limit));

beforeEach(() => {
  held = numbered(260);
  readPart.mockClear();
  request.mockReset();
  request.mockImplementation(async (_document: unknown, { input }: GetCommentsQueryVariables) => ({
    comments: readPartOf(held, input.offset, input.limit),
  }));
});

describe('reading from the top', () => {
  it('takes one read for up to 100 comments', async () => {
    const list = await readFromTop(100, readPart);
    expect(readPart.mock.calls).toEqual([[0, 100]]);
    expect(list).toMatchObject({ totalCount: 260, hasMore: true });
    expect(list.comments).toHaveLength(100);
  });

  it('puts a longer list together, and stops where the reader or the thread stops', async () => {
    const wanted = await readFromTop(240, readPart);
    expect(uuidsOf(wanted.comments)).toEqual(uuidsOf(held.slice(0, 240)));
    expect(wanted.hasMore).toBe(true);
    expect(readPart).toHaveBeenCalledTimes(3);

    const all = await readFromTop(400, readPart);
    expect(uuidsOf(all.comments)).toEqual(uuidsOf(held));
    expect(all.hasMore).toBe(false);
    expect(readPart).toHaveBeenCalledTimes(6);
  });

  it('has a comment once that is in two parts, because another one came in between', async () => {
    readPart.mockImplementationOnce(async (offset, limit) => {
      const part = readPartOf(held, offset, limit);
      held = [comment('new', 'New'), ...held];
      return part;
    });
    const list = await readFromTop(160, readPart);
    expect(uuidsOf(list.comments)).toEqual(uuidsOf(held.slice(1, 160)));
  });
});

const renderPages = (pageSize: number) =>
  renderHook(
    (sortBy: SortMode) => useCommentPages({ entityType: 'climb', entityId: 'climb-1', sortBy, token: null, pageSize }),
    { initialProps: 'new' as SortMode },
  );

/** The first page of the thread is there. */
async function openPages(pageSize = PAGE_SIZE) {
  const { result, rerender } = renderPages(pageSize);
  await act(() => result.current.read());
  return { result, pickOrder: rerender };
}

/** From here on every read waits, and answers with what the server held when it was asked. */
function holdReads() {
  const waiting: ((outcome?: 'fails') => Promise<void>)[] = [];
  request.mockImplementation((_document: unknown, { input }: GetCommentsQueryVariables) => {
    const answer = { comments: readPartOf(held, input.offset, input.limit) };
    return new Promise((resolve, reject) =>
      waiting.push((outcome) => act(async () => (outcome ? reject(new TypeError('fetch failed')) : resolve(answer)))),
    );
  });
  return waiting;
}

it('keeps more than 100 comments on the page when the thread is read again', async () => {
  const { result } = await openPages();
  while (result.current.comments.length < 120) {
    await act(() => result.current.loadMore());
  }
  held = [comment('new', 'New'), ...held];
  await act(() => result.current.read());
  expect(uuidsOf(result.current.comments)).toEqual(uuidsOf(held.slice(0, 120)));
});

it('brings the next replies when the climber sends one in the meantime', async () => {
  const { result } = await openPages(REPLY_PAGE_SIZE);
  const waiting = holdReads();
  const sent = comment('sent', 'Try the left foot.');
  // All in one act, so nothing is rendered in between.
  act(() => {
    void result.current.loadMore();
    held = [comment('other', 'Not for me.'), sent, ...held];
    result.current.addComment(sent);
    void result.current.read();
  });
  expect(uuidsOf(result.current.comments)).toEqual(uuidsOf(held.slice(1, 52)));

  await waiting[0]();
  expect(result.current.comments).toHaveLength(51);
  await waiting[1]();
  expect(uuidsOf(result.current.comments)).toEqual(uuidsOf(held.slice(0, 100)));
  expect(result.current.nextPage).toBe('came');
});

it('leaves the reply a climber has just sent when an answer from before it is the first one', async () => {
  held = numbered(2);
  const { result } = renderPages(REPLY_PAGE_SIZE);
  const waiting = holdReads();
  act(() => void result.current.read());
  const sent = comment('sent', 'Try the left foot.');
  held = [sent, ...held];
  act(() => result.current.addComment(sent));
  act(() => void result.current.read());
  await waiting[0]();
  expect(uuidsOf(result.current.comments)).toEqual(['sent']);
  await waiting[1]();
  expect(uuidsOf(result.current.comments)).toEqual(['sent', '0', '1']);
});

it('leaves the page empty when the only reply is deleted and answers from before that come', async () => {
  held = numbered(1);
  const { result } = await openPages(REPLY_PAGE_SIZE);
  const waiting = holdReads();
  act(() => void result.current.read());
  act(() => void result.current.read());
  held = [];
  act(() => result.current.removeComment('0'));
  // One comes before the newest answer, which is empty as well, and one after it.
  for (const older of [0, 2, 1]) {
    await waiting[older]();
    expect(result.current.comments).toEqual([]);
  }
});

it('says that a page could not be read when a refresh that has overtaken it fails', async () => {
  const { result } = await openPages();
  const waiting = holdReads();
  const failed = vi.fn();
  act(() => void result.current.loadMore().catch(failed));
  act(() => void result.current.read().catch(() => undefined));
  await waiting[0]();
  expect(result.current.nextPage).toBe('loading');
  await waiting[1]('fails');
  expect(failed).toHaveBeenCalledTimes(1);
  expect(result.current.nextPage).toBe('idle');
});

describe('how many comments a read asks for', () => {
  const lastAsked = () => request.mock.lastCall?.[1].input.limit;

  it('is what the page has, and one page more for a press, however often it has failed', async () => {
    const { result } = await openPages();
    request.mockRejectedValue(new TypeError('fetch failed'));
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await act(() => result.current.read().catch(() => undefined));
      expect(lastAsked()).toBe(20);
      await act(() => result.current.loadMore().catch(() => undefined));
      expect(lastAsked()).toBe(40);
    }
  });

  it('starts again at one page in another order, and not in the order that is still on the page', async () => {
    const { result, pickOrder } = await openPages();
    await act(() => result.current.loadMore());
    const waiting = holdReads();
    pickOrder('top');
    act(() => void result.current.read());
    expect(lastAsked()).toBe(20);

    pickOrder('new');
    act(() => void result.current.read());
    expect(lastAsked()).toBe(40);
    await waiting[1]();
    expect(result.current.comments).toHaveLength(40);
  });

  it('is two pages when the next one is asked for while another order is on its way', async () => {
    const { result, pickOrder } = await openPages();
    pickOrder('top');
    holdReads();
    act(() => void result.current.read());
    act(() => void result.current.loadMore());
    expect(lastAsked()).toBe(40);
  });
});

describe('what the climber changed', () => {
  it('stays when an answer from before it comes, and makes way for a newer one', async () => {
    const { result } = await openPages();
    const waiting = holdReads();
    act(() => void result.current.loadMore());
    const edited = comment('3', 'With the left foot');
    act(() => result.current.updateComment(edited));
    held = held.with(3, { ...edited, upvotes: 4 });
    await waiting[0]();
    expect(result.current.comments[3]).toEqual(edited);

    act(() => void result.current.read());
    await waiting[2]();
    expect(result.current.comments).toHaveLength(40);
    expect(result.current.comments[3]).toEqual({ ...edited, upvotes: 4 });
  });

  it('is gone at once when it was deleted, and comes back as deleted when it has replies', async () => {
    const { result } = await openPages();
    const waiting = holdReads();
    act(() => void result.current.read());
    held = held.with(3, comment('3', '', { body: null, isDeleted: true, replyCount: 2 }));
    act(() => result.current.removeComment('3'));
    expect(uuidsOf(result.current.comments)).not.toContain('3');
    expect(result.current.totalCount).toBe(259);

    await waiting[0]();
    expect(uuidsOf(result.current.comments)).not.toContain('3');
    await waiting[1]();
    expect(result.current.comments[3]).toEqual(held[3]);
    expect(result.current.totalCount).toBe(260);
  });
});
