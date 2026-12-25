/**
 * The comment subscription is the one socket a signed-out visitor used to open
 * on a board front door. W-17's DoD ("no WebSocket opens on any board route")
 * rests on this gate, and nothing else in the tree fails if it regresses — the
 * page still renders, it just starts dialling the backend again for every
 * crawler. Hence a test that watches the client factory, not the UI.
 */
import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import CommentSection from '../comment-section';
import { REFUSALS } from './refused-comment';

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
  Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

const site = vi.hoisted(() => ({
  said: [] as string[],
  /** How the next request ends. */
  answer: async (): Promise<unknown> => ({}),
}));

let mockAuthState = { token: 'test-token', isLoading: false, isAuthenticated: true, error: null };
vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: () => mockAuthState,
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}));

vi.mock('@/app/components/providers/snackbar-provider', () => ({
  useSnackbar: () => ({ showMessage: (words: string) => void site.said.push(words) }),
}));

vi.mock('@/app/lib/graphql/client', () => ({
  createGraphQLHttpClient: () => ({ request: () => site.answer() }),
}));

vi.mock('@/app/lib/backend-url', () => ({
  getBackendWsUrl: () => 'wss://ws.example.test/graphql',
}));

const mockRelease = vi.fn();
const mockAcquireRealtimeClient = vi.fn(() => ({ client: {}, release: mockRelease }));
const mockSubscribe = vi.fn(() => vi.fn());
vi.mock('@/app/lib/realtime/graphql-client', () => ({
  acquireRealtimeClient: (...args: unknown[]) => mockAcquireRealtimeClient(...(args as [])),
  subscribe: (...args: unknown[]) => mockSubscribe(...(args as [])),
}));

vi.mock('@boardsesh/graphql/operations', () => ({
  ADD_COMMENT: 'ADD_COMMENT',
  COMMENT_UPDATES_SUBSCRIPTION: 'COMMENT_UPDATES_SUBSCRIPTION',
}));

vi.mock('../comment-list', () => ({
  default: () => <div data-testid="comment-list" />,
}));

describe('CommentSection live updates', () => {
  beforeEach(() => {
    mockAcquireRealtimeClient.mockClear();
    mockRelease.mockClear();
    mockSubscribe.mockClear();
    mockAuthState = { token: 'test-token', isLoading: false, isAuthenticated: true, error: null };
  });

  it('opens no WebSocket for an anonymous reader', async () => {
    mockAuthState = { token: null as unknown as string, isLoading: false, isAuthenticated: false, error: null };

    render(<CommentSection entityType="climb" entityId="climb-1" />);

    // The thread itself still renders — anonymous readers (and crawlers) keep
    // the HTTP-fetched comment list.
    expect(screen.getByTestId('comment-list')).toBeTruthy();
    await waitFor(() => {
      expect(mockAcquireRealtimeClient).not.toHaveBeenCalled();
    });
    expect(mockSubscribe).not.toHaveBeenCalled();
  });

  it("subscribes once on the tab's shared socket for a signed-in reader and releases it on unmount", async () => {
    const view = render(<CommentSection entityType="climb" entityId="climb-1" />);

    await waitFor(() => {
      expect(mockAcquireRealtimeClient).toHaveBeenCalledTimes(1);
    });
    expect(mockAcquireRealtimeClient).toHaveBeenCalledWith({
      url: 'wss://ws.example.test/graphql',
      authToken: 'test-token',
    });
    expect(mockSubscribe).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(mockRelease).toHaveBeenCalledOnce();
  });
});

describe('a new comment', () => {
  beforeEach(() => {
    mockAuthState = { token: 'test-token', isLoading: false, isAuthenticated: true, error: null };
    Object.assign(site, { said: [], answer: async () => ({}) });
  });

  const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');
  const post = (words: string) => {
    render(<CommentSection entityType="climb" entityId="climb-1" />);
    fireEvent.change(field(), { target: { value: words } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
  };

  it.each(REFUSALS)('that does not go up %s says so, and keeps the words', async (_why, answer, words) => {
    site.answer = answer;
    post('My words');
    await waitFor(() => expect(site.said).toEqual([words ?? 'Failed to post comment']));
    await waitFor(() => expect(field().disabled).toBe(false));
    expect(field().value).toBe('My words');
  });

  it('keeps the words while they are not signed in yet', async () => {
    mockAuthState = { token: null as unknown as string, isLoading: false, isAuthenticated: true, error: null };
    post('My words');
    await waitFor(() => expect(site.said).toEqual(['Failed to post comment']));
    expect(field().value).toBe('My words');
  });

  it('empties the field once it is up', async () => {
    post('My words');
    await waitFor(() => expect(field().value).toBe(''));
    expect(site.said).toEqual([]);
  });
});
