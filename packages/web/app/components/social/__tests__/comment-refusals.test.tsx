/**
 * What a climber is told when their words don't go up, beyond the reasons in
 * `comment-not-sent.test.tsx`, and where the cursor is after it.
 */
import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import type { Comment } from '@boardsesh/shared-schema';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import CommentItem from '../comment-item';
import CommentSection from '../comment-section';

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
}));

const { request, showMessage, auth } = vi.hoisted(() => ({
  request: vi.fn(),
  showMessage: vi.fn(),
  auth: { token: 'test-token' as string | null, isAuthenticated: true },
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => auth }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'authenticated' }) }));
vi.mock('@/app/components/providers/snackbar-provider', () => ({ useSnackbar: () => ({ showMessage }) }));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request }) }));
vi.mock('@/app/lib/backend-url', () => ({ getBackendWsUrl: () => null }));
vi.mock('@/app/lib/realtime/graphql-client', () => ({ acquireRealtimeClient: vi.fn(), subscribe: vi.fn() }));
vi.mock('@/app/components/i18n/locale-link', () => ({
  default: ({ children }: { children?: React.ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock('../vote-button', () => ({ default: () => null }));
vi.mock('../comment-list', () => ({ default: () => null }));

const COMMENT: Comment = {
  uuid: 'comment-1',
  userId: 'user-1',
  userDisplayName: 'Alex',
  entityType: 'climb',
  entityId: 'climb-1',
  body: 'Heel hook on the last move.',
  isDeleted: false,
  replyCount: 0,
  upvotes: 0,
  downvotes: 0,
  voteScore: 0,
  userVote: 0,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

const WORDS_REFUSED = 'This can’t be posted. Change the words and try again.';

/** What graphql-request throws when the backend answers with an error. */
function refusal(message: string, code?: string) {
  return Object.assign(new Error('GraphQL Error'), {
    response: { errors: [{ message, ...(code ? { extensions: { code } } : {}) }] },
  });
}

const commentItem = () => (
  <CommentItem
    comment={COMMENT}
    onCommentUpdated={vi.fn()}
    onCommentDeleted={vi.fn()}
    entityType="climb"
    entityId="climb-1"
  />
);

function replyWith(body: string): HTMLElement {
  render(commentItem());
  fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
  const field = screen.getByPlaceholderText('Write a reply...');
  fireEvent.change(field, { target: { value: body } });
  fireEvent.click(screen.getByRole('button', { name: 'Post' }));
  return field;
}

describe('a refused reply', () => {
  beforeEach(() => {
    request.mockReset();
    showMessage.mockReset();
    Object.assign(auth, { token: 'test-token', isAuthenticated: true });
  });

  it.each([
    ['its words', refusal('server text', 'COMMENT_WORDS_REFUSED'), WORDS_REFUSED],
    ['too many at once', refusal('server text', 'RATE_LIMITED'), 'That was a lot at once. Try again in a minute.'],
    [
      'a comment that is gone',
      refusal('Cannot reply to a deleted comment'),
      'That comment is gone, so you can’t reply to it.',
    ],
    ['a sign-in that ended', refusal('Authentication required to perform this operation'), 'You must be signed in'],
    ['a sign-in that was refused', refusal('server text', 'UNAUTHENTICATED'), 'You must be signed in'],
    ['a failure on our side', refusal('server text', 'INTERNAL_SERVER_ERROR'), 'Failed to post reply'],
    ['a server that is not there for now', refusal('server text', 'SERVICE_UNAVAILABLE'), 'Failed to post reply'],
    ['no answer at all', new TypeError('fetch failed'), 'Failed to post reply'],
  ])('stays in the field, with the reason shown: %s', async (_reason, error, shown) => {
    request.mockRejectedValue(error);
    const field = replyWith('Try the left foot.');

    await waitFor(() => expect(showMessage).toHaveBeenCalledWith(shown, 'error'));
    await waitFor(() => expect(field).toHaveProperty('disabled', false));
    expect(field).toHaveProperty('value', 'Try the left foot.');
  });

  it('stays in the field when the sign-in ended while it was typed', async () => {
    const { rerender } = render(commentItem());
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    const field = screen.getByPlaceholderText('Write a reply...');
    fireEvent.change(field, { target: { value: 'Try the left foot.' } });
    Object.assign(auth, { token: null, isAuthenticated: false });
    rerender(commentItem());
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));

    await waitFor(() => expect(showMessage).toHaveBeenCalledWith('You must be signed in', 'error'));
    expect(field).toHaveProperty('value', 'Try the left foot.');
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ['the button was pressed', () => screen.getByRole('button', { name: 'Post' }).focus()],
    ['the browser took it out of the disabled field', (field: HTMLElement) => field.blur()],
  ])('has the cursor back in it, ready to be changed, when %s', async (_name, loseCursor) => {
    request.mockRejectedValue(refusal('server text', 'COMMENT_WORDS_REFUSED'));
    const field = replyWith('');
    fireEvent.change(field, { target: { value: 'Try the left foot.' } });
    loseCursor(field);
    expect(document.activeElement).not.toBe(field);

    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(field).toHaveProperty('disabled', false);
  });

  it('leaves the cursor where the climber has put it in the meantime', async () => {
    const elsewhere = document.body.appendChild(document.createElement('input'));
    request.mockRejectedValue(refusal('server text', 'COMMENT_WORDS_REFUSED'));
    const field = replyWith('Try the left foot.');
    elsewhere.focus();

    await waitFor(() => expect(field).toHaveProperty('disabled', false));
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('is not sent with the keyboard while it is too long', () => {
    const field = replyWith('');
    fireEvent.change(field, { target: { value: 'a'.repeat(2001) } });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(request).not.toHaveBeenCalled();

    request.mockRejectedValue(refusal('server text', 'RATE_LIMITED'));
    fireEvent.change(field, { target: { value: 'a'.repeat(2000) } });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('shows under the comment and closes the field once the server takes it', async () => {
    request.mockResolvedValue({ addComment: { ...COMMENT, uuid: 'reply-1', body: 'Try the left foot.' } });
    replyWith('Try the left foot.');

    await waitFor(() => expect(screen.queryByPlaceholderText('Write a reply...')).toBeNull());
    expect(screen.getByText('Try the left foot.')).toBeTruthy();
    expect(showMessage).not.toHaveBeenCalled();
  });
});

describe('a new comment', () => {
  function postComment(body: string): HTMLElement {
    render(<CommentSection entityType="climb" entityId="climb-1" />);
    const field = screen.getByPlaceholderText('Share your thoughts...');
    fireEvent.change(field, { target: { value: body } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    return field;
  }

  beforeEach(() => {
    request.mockReset();
    showMessage.mockReset();
    Object.assign(auth, { token: 'test-token', isAuthenticated: true });
  });

  it('leaves an empty field once it is posted', async () => {
    request.mockResolvedValue({ addComment: COMMENT });
    const field = postComment('Try the left foot.');

    await waitFor(() => expect(field).toHaveProperty('value', ''));
    expect(showMessage).not.toHaveBeenCalled();
    // Nothing to change, so the cursor stays out and a phone's keyboard stays down.
    expect(field).toHaveProperty('disabled', false);
    expect(document.activeElement).not.toBe(field);
  });
});
