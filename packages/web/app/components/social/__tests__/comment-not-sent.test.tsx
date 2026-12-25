import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { Comment } from '@boardsesh/shared-schema';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import CommentItem from '../comment-item';
import { REFUSALS } from './refused-comment';

vi.mock('react-i18next', () => {
  const translators = new Map<string | undefined, (key: string, options?: Record<string, unknown>) => string>();
  return {
    useTranslation: (ns?: string) => {
      const t = translators.get(ns) ?? ((key, options) => tFromCatalog(ns, key, options));
      translators.set(ns, t);
      return { t, i18n: { language: 'en-US' } };
    },
  };
});
const site = vi.hoisted(() => ({
  token: 'test-token' as string | null,
  said: [] as string[],
  /** How the next request ends. */
  answer: async (): Promise<unknown> => ({}),
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: () => ({ token: site.token, isAuthenticated: true }),
}));
vi.mock('@/app/components/providers/snackbar-provider', () => {
  const showMessage = (words: string) => void site.said.push(words);
  return { useSnackbar: () => ({ showMessage }) };
});
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request: () => site.answer() }) }));
vi.mock('@/app/components/i18n/locale-link', () => ({ default: () => null }));
vi.mock('@/app/components/ui/confirm-popover', () => ({ ConfirmPopover: () => null }));
vi.mock('../vote-button', () => ({ default: () => null }));

const comment: Comment = {
  uuid: 'comment-1',
  userId: 'me',
  userDisplayName: 'Alex',
  entityType: 'climb',
  entityId: 'climb-1',
  body: 'Nice one',
  isDeleted: false,
  replyCount: 0,
  upvotes: 0,
  downvotes: 0,
  voteScore: 0,
  userVote: 0,
  createdAt: '2026-12-25T10:00:00.000Z',
  updatedAt: '2026-12-25T10:00:00.000Z',
};
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const write = (words: string, button: string) => {
  fireEvent.change(field(), { target: { value: words } });
  fireEvent.click(screen.getByRole('button', { name: button }));
};
const item = () =>
  render(
    <CommentItem
      comment={comment}
      onCommentUpdated={() => {}}
      onCommentDeleted={() => {}}
      entityType="climb"
      entityId="climb-1"
      currentUserId="me"
    />,
  );

beforeEach(() => Object.assign(site, { token: 'test-token', said: [], answer: async () => ({}) }));
afterEach(cleanup);

// A new comment is in comment-section-subscription.test.tsx, with the rest of the section.
describe.each<[string, () => void, string, string]>([
  [
    'a reply',
    () => {
      item();
      fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    },
    'Post',
    'Failed to post reply',
  ],
  [
    'an edit',
    () => {
      item();
      fireEvent.click(screen.getByRole('button', { name: tFromCatalog('common', 'comment.delete.editAria') }));
    },
    'Save',
    'Failed to update comment',
  ],
])('%s that does not go up', (_what, open, button, failed) => {
  it.each(REFUSALS)('%s says so, and keeps the words', async (_why, answer, words) => {
    site.answer = answer;
    open();
    write('My words', button);
    await waitFor(() => expect(site.said).toEqual([words ?? failed]));
    await waitFor(() => expect(field().disabled).toBe(false));
    expect(field().value).toBe('My words');
  });

  it('keeps the words while they are not signed in yet', async () => {
    site.token = null;
    open();
    write('My words', button);
    await waitFor(() => expect(site.said).toEqual([failed]));
    expect(field().value).toBe('My words');
  });
});
