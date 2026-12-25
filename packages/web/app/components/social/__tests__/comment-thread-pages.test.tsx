/**
 * How a reader gets to the comments after the first page, and what that does with
 * a refresh under way at the same moment. The list and the rows are the real ones,
 * without their vote buttons.
 * The marker under the list comes into view when a test says so.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import type { Comment } from '@boardsesh/shared-schema';
import {
  DELETE_COMMENT,
  GET_COMMENTS,
  UPDATE_COMMENT,
  type DeleteCommentMutationVariables,
  type GetCommentsQueryVariables,
} from '@boardsesh/graphql/operations';
import { comment, readPartOf } from '@/app/__test-helpers__/comment-thread-fixture';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import CommentSection from '../comment-section';

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
}));

const { request, showMessage, live } = vi.hoisted(() => ({
  request: vi.fn(),
  showMessage: vi.fn(),
  live: { next: null as ((update: { commentUpdates: object }) => void) | null },
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: () => ({ token: 'token-1', isAuthenticated: true }),
}));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }),
}));
vi.mock('@/app/components/providers/snackbar-provider', () => ({ useSnackbar: () => ({ showMessage }) }));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request }) }));
vi.mock('@/app/lib/backend-url', () => ({ getBackendWsUrl: () => 'wss://ws.example.test/graphql' }));
vi.mock('@/app/lib/realtime/graphql-client', () => ({
  acquireRealtimeClient: () => ({ client: {}, release: vi.fn() }),
  subscribe: (_client: unknown, _operation: unknown, sink: { next: typeof live.next }) => {
    live.next = sink.next;
    return vi.fn();
  },
}));
// Forty rows of these take most of the time a test has.
vi.mock('../vote-button', () => ({ default: () => null }));
vi.mock('@/app/components/i18n/locale-link', () => ({
  default: ({ children }: { children?: React.ReactNode }) => <a href="/">{children}</a>,
}));

/** Tells about a marker only when it comes into view or leaves it, like the browser. */
class ObserverMock {
  static all: ObserverMock[] = [];
  watched: Element[] = [];
  constructor(private readonly tell: IntersectionObserverCallback) {
    ObserverMock.all.push(this);
  }
  observe(element: Element) {
    this.watched.push(element);
  }
  disconnect() {
    this.watched = [];
  }
  static marker(isIntersecting: boolean) {
    act(() => {
      for (const observer of ObserverMock.all) {
        for (const target of observer.watched) {
          observer.tell(
            [{ isIntersecting, target } as unknown as IntersectionObserverEntry],
            {} as IntersectionObserver,
          );
        }
      }
    });
  }
}

const markerComesIntoView = () => ObserverMock.marker(true);
const markerLeaves = () => ObserverMock.marker(false);

/** What the server holds: the comments of each thread, newest first, and the replies under each comment. */
let threads: Record<string, Comment[]>;
let replies: Record<string, Comment[]>;
/** Reads that wait: each one answers, with what the server held when it was asked, once a test calls it. */
let waiting: ((outcome?: 'fails') => Promise<void>)[] | null;
/** The server has an edit or a delete at once, and says so when this ends. */
let saved: Promise<void>;
let isOffline: boolean;

const numbered = (count: number, name = 'Comment') =>
  Array.from({ length: count }, (_, index) => comment(`${name}-${index + 1}`, `${name} ${index + 1}`));
const bodies = (name = 'Comment') => screen.queryAllByText(new RegExp(`^${name} \\d+$`)).map((row) => row.textContent);
const bodiesOf = (rows: Comment[]) => rows.map((row) => row.body);
/** The comments in the element that has the focus: just the one when that is a row, all of them when it is the page. */
const focusedBodies = () =>
  within(document.activeElement as HTMLElement)
    .queryAllByText(/^Comment \d+$/)
    .map((row) => row.textContent);
const reads = () => request.mock.calls.filter(([document]) => document === GET_COMMENTS);

beforeEach(() => {
  threads = { 'climb-1': numbered(45), 'climb-2': numbered(3, 'Other') };
  replies = {};
  waiting = null;
  saved = Promise.resolve();
  isOffline = false;
  live.next = null;
  ObserverMock.all = [];
  vi.stubGlobal('IntersectionObserver', ObserverMock);
  showMessage.mockReset();
  request.mockReset();
  request.mockImplementation((document: unknown, variables: GetCommentsQueryVariables) => {
    if (document === DELETE_COMMENT) {
      const { commentUuid } = variables as unknown as DeleteCommentMutationVariables;
      threads['climb-1'] = threads['climb-1'].filter((row) => row.uuid !== commentUuid);
      return saved.then(() => ({ deleteComment: true }));
    }
    if (document === UPDATE_COMMENT) {
      return saved.then(() => ({ updateComment: threads['climb-1'][1] }));
    }
    const { entityId, parentCommentUuid, sortBy, limit, offset } = variables.input;
    const newest = parentCommentUuid ? replies[parentCommentUuid] : threads[entityId];
    const answer = { comments: readPartOf(sortBy === 'top' ? newest.toReversed() : newest, offset, limit) };
    if (isOffline) {
      return Promise.reject(new TypeError('fetch failed'));
    }
    if (!waiting) {
      return Promise.resolve(answer);
    }
    return new Promise((resolve, reject) =>
      waiting?.push((outcome) => act(async () => (outcome ? reject(new TypeError('fetch failed')) : resolve(answer)))),
    );
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const thread = (entityId = 'climb-1') => <CommentSection entityType="climb" entityId={entityId} />;

/** The first page is there. Every read after this one waits for the test. */
async function openThread() {
  const view = render(thread());
  await waitFor(() => expect(bodies()).toHaveLength(20));
  waiting = [];
  return view;
}

function somebodyComments() {
  act(() => live.next?.({ commentUpdates: {} }));
}

const moreButton = () => screen.getByText('Show more comments');

describe('the marker under a full page', () => {
  it('brings the next page each time it comes into view, until all the comments are there', async () => {
    render(thread());
    await waitFor(() => expect(bodies()).toHaveLength(20));

    markerComesIntoView();
    await waitFor(() => expect(bodies()).toHaveLength(40));
    markerLeaves();
    markerComesIntoView();
    await waitFor(() => expect(bodies()).toHaveLength(45));
    expect(bodies()).toEqual(bodiesOf(threads['climb-1']));
    expect(screen.queryByText('Show more comments')).toBeNull();
  });

  it('brings one page, not two, when it comes back before the page is there', async () => {
    await openThread();
    markerComesIntoView();
    markerLeaves();
    markerComesIntoView();
    expect(waiting).toHaveLength(1);
    await waiting![0]();

    expect(bodies()).toHaveLength(40);
    expect(waiting).toHaveLength(1);
  });

  it('says so when the page could not be read, and brings it the next time', async () => {
    render(thread());
    await waitFor(() => expect(bodies()).toHaveLength(20));
    isOffline = true;
    markerComesIntoView();
    await waitFor(() => expect(showMessage).toHaveBeenCalledWith('Failed to load more comments', 'error'));
    expect(bodies()).toHaveLength(20);
    // It is still in view, and does not ask on and on.
    expect(reads()).toHaveLength(2);

    isOffline = false;
    markerLeaves();
    markerComesIntoView();
    await waitFor(() => expect(bodies()).toHaveLength(40));
    expect(showMessage).toHaveBeenCalledTimes(1);
  });
});

describe('the next page', () => {
  it.each([
    ['came in on top', () => [comment('new', 'Comment 100'), ...threads['climb-1']]],
    ['were deleted', () => threads['climb-1'].filter((_, index) => index !== 3 && index !== 19)],
    ['moved down', () => [...threads['climb-1'].slice(1, 30), threads['climb-1'][0], ...threads['climb-1'].slice(30)]],
  ])('shows every comment once when some %s since the first one', async (_name, change) => {
    render(thread());
    await waitFor(() => expect(bodies()).toHaveLength(20));
    threads['climb-1'] = change();

    markerComesIntoView();
    await waitFor(() => expect(bodies()).toHaveLength(40));
    expect(bodies()).toEqual(bodiesOf(threads['climb-1'].slice(0, 40)));
  });
});

describe('a refresh and the next page at the same time', () => {
  const somebodyDeletesAndSomebodyPosts = () => {
    threads['climb-1'] = [comment('new', 'Comment 100'), ...threads['climb-1'].toSpliced(3, 2)];
  };

  it.each([
    ['the refresh starts first and answers first', 'refresh', [0, 1]],
    ['the refresh starts first and answers last', 'refresh', [1, 0]],
    ['the page starts first and answers first', 'page', [0, 1]],
    ['the page starts first and answers last', 'page', [1, 0]],
  ])("keep each other's comments when %s", async (_name, first, answers) => {
    await openThread();
    const starts = first === 'page' ? [markerComesIntoView, somebodyComments] : [somebodyComments, markerComesIntoView];
    starts[0]();
    somebodyDeletesAndSomebodyPosts();
    starts[1]();
    await waitFor(() => expect(waiting).toHaveLength(2));

    await waiting![answers[0]]();
    await waiting![answers[1]]();
    expect(bodies()).toEqual(bodiesOf(threads['climb-1'].slice(0, 40)));
  });

  it('bring the page when only the older read fails', async () => {
    await openThread();
    markerComesIntoView();
    somebodyComments();
    await waitFor(() => expect(waiting).toHaveLength(2));
    await waiting![0]('fails');
    await waiting![1]();
    expect(bodies()).toHaveLength(40);
    expect(showMessage).not.toHaveBeenCalled();
  });

  it('let the reader go on once the refresh has brought the page', async () => {
    await openThread();
    markerComesIntoView();
    somebodyComments();
    await waitFor(() => expect(waiting).toHaveLength(2));
    await waiting![1]();
    expect(bodies()).toHaveLength(40);

    markerLeaves();
    markerComesIntoView();
    expect(waiting).toHaveLength(3);
    await waiting![2]();
    expect(bodies()).toHaveLength(45);
    // The first one asked for, and nobody has to hear about it.
    await waiting![0]('fails');
    expect(showMessage).not.toHaveBeenCalled();
    expect(bodies()).toHaveLength(45);
  });

  it('does not bring back a comment its author has just deleted', async () => {
    threads['climb-1'][1].userId = 'me';
    await openThread();
    markerComesIntoView();
    fireEvent.click(screen.getByLabelText('Delete comment'));
    fireEvent.click(await screen.findByText('Delete'));
    await waitFor(() => expect(screen.queryByText('Comment 2')).toBeNull());
    expect(screen.getByText('44 comments')).toBeTruthy();

    // The page that was asked for before that still has it.
    await waiting![0]();
    expect(screen.queryByText('Comment 2')).toBeNull();
    await waiting![1]();
    expect(bodies()).toEqual(bodiesOf(threads['climb-1'].slice(0, 40)));
    expect(screen.getByText('44 comments')).toBeTruthy();
  });
});

describe('another order', () => {
  const isPressed = (name: string) => screen.getByText(name).getAttribute('aria-pressed') === 'true';

  it('starts at one page, and shows that it is on its way', async () => {
    await openThread();
    markerComesIntoView();
    await waiting![0]();
    expect(bodies()).toHaveLength(40);
    expect(screen.queryByRole('progressbar')).toBeNull();

    fireEvent.click(screen.getByText('Top'));
    expect(bodies()).toEqual(bodiesOf(threads['climb-1'].slice(0, 40)));
    expect(screen.getByRole('progressbar')).toBeTruthy();
    await waiting![1]();
    expect(bodies()).toEqual(bodiesOf(threads['climb-1'].toReversed().slice(0, 20)));
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('that could not be read leaves the comments and their order', async () => {
    await openThread();
    markerComesIntoView();
    await waiting![0]();
    fireEvent.click(screen.getByText('Top'));
    expect(isPressed('Top')).toBe(true);
    await waiting![1]('fails');

    expect(showMessage.mock.calls).toEqual([['The comments didn’t load.', 'error']]);
    expect(isPressed('New')).toBe(true);
    expect(bodies()).toEqual(bodiesOf(threads['climb-1'].slice(0, 40)));
    // The order that is pressed again is read again, as far as the reader had it.
    await waiting![2]();
    expect(bodies()).toEqual(bodiesOf(threads['climb-1'].slice(0, 40)));
  });

  it.each([
    ['a delete', 'Delete comment', 'Delete'],
    ['an edit', 'Edit comment', 'Save'],
  ])('is still the one on the page when it was picked before %s had ended', async (_name, opens, confirms) => {
    threads['climb-1'][1].userId = 'me';
    await openThread();
    let ends = () => {};
    saved = new Promise((resolve) => (ends = resolve));
    fireEvent.click(screen.getByLabelText(opens));
    fireEvent.click(await screen.findByText(confirms));
    fireEvent.click(screen.getByText('Top'));
    await act(async () => ends());
    await waitFor(() => expect(waiting).toHaveLength(2));
    await waiting![0]();
    await waiting![1]();

    expect(isPressed('Top')).toBe(true);
    expect(bodies()).toEqual(bodiesOf(threads['climb-1'].toReversed().slice(0, 20)));
    expect(screen.queryByRole('progressbar', { hidden: true })).toBeNull();
  });
});

describe('another list while a page is on its way', () => {
  it.each([
    ['first', [0, 1]],
    ['last', [1, 0]],
  ])('never mixes two orders when the old one answers %s', async (_name, answers) => {
    await openThread();
    markerComesIntoView();
    fireEvent.click(screen.getByText('Top'));
    await waitFor(() => expect(waiting).toHaveLength(2));

    const newest = bodiesOf(threads['climb-1']).slice(0, 20);
    const top = bodiesOf(threads['climb-1']).toReversed();
    for (const answer of answers) {
      await waiting![answer]();
      const shown = bodies();
      expect([newest, top.slice(0, shown.length)]).toContainEqual(shown);
    }
    // One page of the new order, and the one that was asked for.
    expect(bodies()).toEqual(top.slice(0, 40));

    markerLeaves();
    markerComesIntoView();
    await waiting![2]();
    expect(bodies()).toEqual(top);
  });

  it('keeps the answer for the old thread out of the new one', async () => {
    const { rerender } = await openThread();
    markerComesIntoView();
    rerender(thread('climb-2'));
    await waitFor(() => expect(waiting).toHaveLength(2));
    await waiting![1]();
    await waiting![0]();

    expect(bodies('Other')).toHaveLength(3);
    expect(bodies()).toHaveLength(0);
  });
});

describe('the button under the comments', () => {
  beforeEach(() => {
    // Not every browser tells a page what is in view.
    vi.stubGlobal('IntersectionObserver', undefined);
  });

  it('brings the rest, and puts the reader on the first new comment', async () => {
    render(thread());
    await waitFor(() => expect(bodies()).toHaveLength(20));

    moreButton().focus();
    fireEvent.click(moreButton());
    await waitFor(() => expect(bodies()).toHaveLength(40));
    expect(focusedBodies()).toEqual(['Comment 21']);

    // The button goes away with this page.
    moreButton().focus();
    fireEvent.click(moreButton());
    await waitFor(() => expect(bodies()).toHaveLength(45));
    expect(screen.queryByText('Show more comments')).toBeNull();
    expect(focusedBodies()).toEqual(['Comment 41']);
  });

  it('brings one page when it is pressed twice', async () => {
    await openThread();
    fireEvent.click(moreButton());
    fireEvent.click(moreButton());
    expect(waiting).toHaveLength(1);
    await waiting![0]();
    expect(bodies()).toHaveLength(40);
  });

  it('stays, with the reader on it, when the page could not be read', async () => {
    await openThread();
    somebodyComments();
    moreButton().focus();
    fireEvent.click(moreButton());
    // The refresh was asked for before the page.
    await waiting![0]();
    expect(bodies()).toHaveLength(20);
    await waiting![1]('fails');
    expect(showMessage).toHaveBeenCalledWith('Failed to load more comments', 'error');
    expect(document.activeElement).toBe(moreButton());

    fireEvent.click(moreButton());
    await waiting![2]();
    expect(bodies()).toHaveLength(40);
  });

  it('leaves somebody alone who is writing in the meantime', async () => {
    await openThread();
    fireEvent.click(moreButton());
    const field = screen.getByPlaceholderText('Share your thoughts...');
    field.focus();
    await waiting![0]();
    expect(bodies()).toHaveLength(40);
    expect(document.activeElement).toBe(field);
  });
});

describe('replies', () => {
  it('come 50 at a time, and stay when the thread is read again', async () => {
    threads['climb-1'] = [comment('first', 'Heel hook on the last move.', { replyCount: 60 })];
    replies = { first: numbered(60, 'Answer') };
    render(thread());
    fireEvent.click(await screen.findByText('Show 60 replies'));
    await waitFor(() => expect(bodies('Answer')).toHaveLength(50));

    isOffline = true;
    fireEvent.click(screen.getByText('Show more replies'));
    await waitFor(() => expect(showMessage).toHaveBeenCalledWith('Failed to load replies', 'error'));
    isOffline = false;
    fireEvent.click(screen.getByText('Show more replies'));
    await waitFor(() => expect(bodies('Answer')).toEqual(bodiesOf(replies.first)));
    expect(screen.queryByText('Show more replies')).toBeNull();

    replies.first = [comment('new', 'Answer 100'), ...replies.first];
    somebodyComments();
    await waitFor(() => expect(bodies('Answer')).toEqual(bodiesOf(replies.first)));
  });

  it.each([
    ['the comment', false, ['Comment 19', 'Comment 20']],
    ['the deleted comment', true, ['Comment 18', 'Comment 19']],
  ])('keep an edit when it and %s above it both go to the next page', async (_name, isDeleted, lastBodies) => {
    Object.assign(threads['climb-1'][19], { replyCount: 50, isDeleted });
    replies = { 'Comment-20': [...numbered(49, 'Answer'), comment('mine', 'Answer 50', { userId: 'me' })] };
    render(thread());
    fireEvent.click(await screen.findByText('Show 50 replies'));
    fireEvent.click(await screen.findByLabelText('Edit comment'));
    const field = screen.getByDisplayValue('Answer 50');
    fireEvent.change(field, { target: { value: 'With the left foot' } });

    threads['climb-1'] = [comment('new', 'Comment 100'), ...threads['climb-1']];
    replies['Comment-20'] = [comment('new-reply', 'Answer 100'), ...replies['Comment-20']];
    somebodyComments();
    await screen.findByText('Comment 100');
    await screen.findByText('Answer 100');
    expect(bodies().slice(-2)).toEqual(lastBodies);
    expect(screen.getByDisplayValue('With the left foot')).toBe(field);
  });
});
