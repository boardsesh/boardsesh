/**
 * What a refresh of the thread leaves alone. It runs on every comment anybody
 * posts and on every new token, so it often lands while somebody is writing.
 * The list, the rows and the vote buttons are the real ones here.
 */
import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import type { Comment } from '@boardsesh/shared-schema';
import { ADD_COMMENT, GET_COMMENTS, type GetCommentsQueryVariables } from '@boardsesh/graphql/operations';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import { refreshSize } from '../comment-reads';
import CommentSection from '../comment-section';

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
}));

const { request, showMessage, auth, live } = vi.hoisted(() => ({
  request: vi.fn(),
  showMessage: vi.fn(),
  auth: { token: 'token-1' as string | null, isAuthenticated: true },
  live: { next: null as ((update: { commentUpdates: object }) => void) | null },
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ ...auth }) }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'authenticated' }) }));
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
vi.mock('@/app/components/i18n/locale-link', () => ({
  default: ({ children }: { children?: React.ReactNode }) => <a href="/">{children}</a>,
}));

function comment(uuid: string, body: string, rest: Partial<Comment> = {}): Comment {
  return {
    uuid,
    userId: 'user-1',
    userDisplayName: 'Alex',
    entityType: 'climb',
    entityId: 'climb-1',
    body,
    isDeleted: false,
    replyCount: 0,
    upvotes: 0,
    downvotes: 0,
    voteScore: 0,
    userVote: 0,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...rest,
  };
}

/** What the server holds: the comments of each thread, and the replies under each comment. */
let threads: Record<string, Comment[]>;
let replies: Record<string, Comment[]>;
let addComment: () => Promise<{ addComment: Comment }>;
/** Reads that wait: each one answers, with what the server held when it was asked, once a test calls it. */
let waiting: ((outcome?: 'fails') => Promise<void>)[] | null;

function readsOf(parentCommentUuid?: string): GetCommentsQueryVariables['input'][] {
  return request.mock.calls
    .filter(([document]) => document === GET_COMMENTS)
    .map(([, variables]) => (variables as GetCommentsQueryVariables).input)
    .filter((input) => input.parentCommentUuid === parentCommentUuid);
}

const thread = (entityId = 'climb-1') => <CommentSection entityType="climb" entityId={entityId} />;

function somebodyComments() {
  act(() => live.next?.({ commentUpdates: {} }));
}

// By text and label here: a role query works out the styles of every row, which is slow on a full page.
async function openReply(body: string): Promise<HTMLElement> {
  fireEvent.click((await screen.findAllByText('Reply')).at(-1)!);
  const field = screen.getByPlaceholderText('Write a reply...');
  fireEvent.change(field, { target: { value: body } });
  return field;
}

function postReply(field: HTMLElement) {
  fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
}

beforeEach(() => {
  threads = { 'climb-1': [comment('first', 'Heel hook on the last move.')], 'climb-2': [] };
  replies = {};
  addComment = () => Promise.reject(new TypeError('fetch failed'));
  waiting = null;
  auth.token = 'token-1';
  auth.isAuthenticated = true;
  live.next = null;
  showMessage.mockReset();
  request.mockReset();
  request.mockImplementation((document: unknown, variables: GetCommentsQueryVariables) => {
    if (document === ADD_COMMENT) {
      return addComment();
    }
    const { entityId, parentCommentUuid, limit = 20, offset = 0 } = variables.input;
    const all = (parentCommentUuid ? replies[parentCommentUuid] : threads[entityId]) ?? [];
    const comments = all.slice(offset, offset + limit);
    const answer = { comments: { comments, totalCount: all.length, hasMore: offset + comments.length < all.length } };
    if (!waiting) {
      return Promise.resolve(answer);
    }
    return new Promise((resolve, reject) =>
      waiting?.push((outcome) => act(async () => (outcome ? reject(new TypeError('fetch failed')) : resolve(answer)))),
    );
  });
});

describe('a refused reply', () => {
  it('stays, in the same field, when somebody else comments', async () => {
    render(thread());
    const field = await openReply('Try the left foot.');
    postReply(field);
    await waitFor(() => expect(showMessage).toHaveBeenCalledWith('Failed to post reply', 'error'));

    threads['climb-1'] = [comment('second', 'Flashed it.'), ...threads['climb-1']];
    somebodyComments();

    expect(await screen.findByText('Flashed it.')).toBeTruthy();
    expect(screen.getByPlaceholderText('Write a reply...')).toBe(field);
    expect(field).toHaveProperty('value', 'Try the left foot.');
  });

  it('stays when the token is renewed, and when the sign-in ends', async () => {
    const { rerender } = render(thread());
    const field = await openReply('Try the left foot.');

    auth.token = 'token-2';
    rerender(thread());
    await waitFor(() => expect(readsOf()).toHaveLength(2));
    expect(screen.getByPlaceholderText('Write a reply...')).toBe(field);

    auth.token = null;
    auth.isAuthenticated = false;
    rerender(thread());
    await waitFor(() => expect(readsOf()).toHaveLength(3));
    postReply(field);
    await waitFor(() => expect(showMessage).toHaveBeenCalledWith('You must be signed in', 'error'));
    expect(screen.getByPlaceholderText('Write a reply...')).toBe(field);
    expect(field).toHaveProperty('value', 'Try the left foot.');
  });

  it('stays under the last comment of a full page when a new one comes in on top', async () => {
    threads['climb-1'] = Array.from({ length: 20 }, (_, index) => comment(`old-${index}`, `Old ${index}`));
    render(thread());
    const field = await openReply('Try the left foot.');

    threads['climb-1'] = [comment('new', 'Flashed it.'), ...threads['climb-1']];
    somebodyComments();

    expect(await screen.findByText('Flashed it.')).toBeTruthy();
    expect(screen.getByPlaceholderText('Write a reply...')).toBe(field);
  });
});

describe('a refresh', () => {
  it('shows the votes as they are now', async () => {
    render(thread());
    await screen.findByText('Heel hook on the last move.');
    const score = () => within(screen.getByLabelText('Upvote').parentElement!);
    expect(score().getByText('0')).toBeTruthy();

    threads['climb-1'] = [comment('first', 'Heel hook on the last move.', { upvotes: 3, userVote: 1 })];
    somebodyComments();
    await waitFor(() => expect(score().getByText('3')).toBeTruthy());
  });

  it('reads open replies again, and leaves closed ones closed', async () => {
    threads['climb-1'] = [
      comment('first', 'Heel hook on the last move.', { replyCount: 1 }),
      comment('other', 'Which feet?', { replyCount: 1 }),
    ];
    replies = { first: [comment('reply-1', 'Not for me.')], other: [comment('reply-9', 'All of them.')] };
    render(thread());
    fireEvent.click((await screen.findAllByText('Show 1 reply'))[0]);
    await screen.findByText('Not for me.');

    replies.first = [comment('reply-2', 'For me it was.'), ...replies.first];
    somebodyComments();

    expect(await screen.findByText('For me it was.')).toBeTruthy();
    expect(screen.getByText('Not for me.')).toBeTruthy();
    expect(screen.queryByText('All of them.')).toBeNull();
    expect(readsOf('other')).toHaveLength(0);
  });

  it('shows a reply once when it arrives before the answer to sending it', async () => {
    threads['climb-1'] = [comment('first', 'Heel hook on the last move.', { replyCount: 1 })];
    replies = { first: [comment('reply-1', 'Not for me.')] };
    let answer: (response: { addComment: Comment }) => void = () => undefined;
    addComment = () => new Promise((resolve) => (answer = resolve));
    render(thread());
    fireEvent.click(await screen.findByText('Show 1 reply'));
    await screen.findByText('Not for me.');
    postReply(await openReply('Try the left foot.'));

    const sent = comment('reply-2', 'Try the left foot.');
    replies.first = [sent, ...replies.first];
    somebodyComments();
    await waitFor(() => expect(readsOf('first')).toHaveLength(2));
    // The read that follows would put it right, so that one waits.
    waiting = [];
    await act(async () => answer({ addComment: sent }));

    await waitFor(() => expect(screen.queryByPlaceholderText('Write a reply...')).toBeNull());
    expect(screen.getAllByText('Try the left foot.')).toHaveLength(1);
  });

  it.each([
    ['shows the older replies too', undefined, ['Not for me.', 'All of them.'], null],
    ['keeps the way to them when that read fails', 'fails' as const, [], 'Show 2 replies'],
  ])('after a climber sends a reply: %s', async (_name, outcome, older, button) => {
    threads['climb-1'] = [comment('first', 'Heel hook on the last move.', { replyCount: 2 })];
    replies = { first: [comment('reply-1', 'Not for me.'), comment('reply-2', 'All of them.')] };
    const sent = comment('reply-3', 'Try the left foot.');
    addComment = () => {
      replies.first = [sent, ...replies.first];
      return Promise.resolve({ addComment: sent });
    };
    render(thread());
    const field = await openReply('Try the left foot.');
    waiting = [];
    postReply(field);
    await waitFor(() => expect(waiting).toHaveLength(1));
    expect(screen.getByText('Show 2 replies')).toBeTruthy();
    await waiting[0](outcome);

    expect(screen.getAllByText('Try the left foot.')).toHaveLength(1);
    expect(older.map((body) => screen.queryAllByText(body).length)).toEqual(older.map(() => 1));
    expect(screen.queryByText(/^Show \d/)?.textContent ?? null).toBe(button);
  });

  it('does not offer to show a first reply that is there already', async () => {
    const sent = comment('reply-1', 'Try the left foot.');
    addComment = () => Promise.resolve({ addComment: sent });
    render(thread());
    const field = await openReply('Try the left foot.');
    waiting = [];
    postReply(field);
    await waitFor(() => expect(waiting).toHaveLength(1));

    threads['climb-1'] = [comment('first', 'Heel hook on the last move.', { replyCount: 1 })];
    somebodyComments();
    // The replies first, then the list.
    await waitFor(() => expect(waiting).toHaveLength(3));
    await waiting[2]();
    expect(screen.getByText('Try the left foot.')).toBeTruthy();
    expect(screen.queryByText('Show 1 reply')).toBeNull();
  });

  it('never shows the comments of one thread in another', async () => {
    const { rerender } = render(thread());
    await screen.findByText('Heel hook on the last move.');

    rerender(thread('climb-2'));
    expect(screen.queryByText('Heel hook on the last move.')).toBeNull();
    expect(await screen.findByText('No comments yet. Say something.')).toBeTruthy();
  });
});

describe('an older answer that comes last', () => {
  const bodies = () => screen.queryAllByText(/^(Oldest|Newest|Best)$/).map((row) => row.textContent);

  it('does not undo the order the climber picked', async () => {
    threads['climb-1'] = [comment('newest', 'Newest'), comment('best', 'Best')];
    render(thread());
    await screen.findByText('Newest');

    waiting = [];
    somebodyComments();
    threads['climb-1'] = [comment('best', 'Best'), comment('newest', 'Newest')];
    fireEvent.click(screen.getByText('Top'));
    await waitFor(() => expect(waiting).toHaveLength(2));
    expect(readsOf().map((input) => input.sortBy)).toEqual(['new', 'new', 'top']);

    await waiting[1]();
    expect(bodies()).toEqual(['Best', 'Newest']);
    await waiting[0]();
    expect(bodies()).toEqual(['Best', 'Newest']);
  });

  it("does not take the climber's own votes off the page", async () => {
    waiting = [];
    auth.token = null;
    auth.isAuthenticated = false;
    const { rerender } = render(thread());
    threads['climb-1'] = [comment('first', 'Heel hook on the last move.', { upvotes: 3, userVote: 1 })];
    auth.token = 'token-1';
    auth.isAuthenticated = true;
    rerender(thread());
    await waitFor(() => expect(waiting).toHaveLength(2));

    await waiting[1]();
    const score = () => screen.getByLabelText('Upvote').parentElement!.textContent;
    expect(score()).toBe('3');
    await waiting[0]();
    expect(score()).toBe('3');
  });

  it('does not take away the reply a climber has just sent', async () => {
    threads['climb-1'] = [comment('first', 'Heel hook on the last move.', { replyCount: 1 })];
    replies = { first: [comment('reply-1', 'Not for me.')] };
    addComment = () => Promise.resolve({ addComment: comment('reply-2', 'Try the left foot.') });
    render(thread());
    fireEvent.click(await screen.findByText('Show 1 reply'));
    await screen.findByText('Not for me.');
    const field = await openReply('Try the left foot.');

    waiting = [];
    somebodyComments();
    await waitFor(() => expect(readsOf('first')).toHaveLength(2));
    postReply(field);
    await waitFor(() => expect(readsOf('first')).toHaveLength(3));

    // The replies are asked for before the list, so the first two are the refresh.
    await waiting[0]();
    await waiting[1]();
    expect(screen.getByText('Try the left foot.')).toBeTruthy();
    expect(screen.getByText('Not for me.')).toBeTruthy();
  });

  it('is still shown while nothing newer is there', async () => {
    threads['climb-1'] = [comment('oldest', 'Oldest')];
    render(thread());
    await screen.findByText('Oldest');

    waiting = [];
    threads['climb-1'] = [comment('newest', 'Newest'), comment('oldest', 'Oldest')];
    somebodyComments();
    threads['climb-1'] = [comment('best', 'Best'), ...threads['climb-1']];
    somebodyComments();
    await waitFor(() => expect(waiting).toHaveLength(2));

    await waiting[0]();
    expect(bodies()).toEqual(['Newest', 'Oldest']);
    await waiting[1]();
    expect(bodies()).toEqual(['Best', 'Newest', 'Oldest']);
  });
});

it.each([
  [0, 20],
  [19, 20],
  [20, 21],
  [99, 100],
  [100, 100],
])(
  'asks for one comment more than the %i on the page, a full page at least and never over the limit',
  (shown, asked) => {
    expect(refreshSize(shown)).toBe(asked);
  },
);
