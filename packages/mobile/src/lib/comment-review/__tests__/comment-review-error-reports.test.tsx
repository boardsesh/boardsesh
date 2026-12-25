// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { GraphQLClient } from 'graphql-request';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** The server hands over all it has of a report, and an error with it. */
const server = vi.hoisted(() => ({ fails: false }));
const seen = vi.hoisted(() => ({ bySentry: vi.fn(), byObserve: vi.fn() }));

vi.mock('../../sentry', () => ({ captureToSentry: seen.bySentry, addBreadcrumbToSentry: seen.bySentry }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => client }));

import { commentReport, commentReviewItem } from '../../../dev/fixtures/comment-reviews';
import { reportHandledError } from '../../error-reporting';
import { setObserveRuntime } from '../../observe-runtime';
import { useCommentDecisions, useCommentReviewQueue } from '../use-comment-review';

const item = commentReviewItem({
  commentUuid: 'the-uuid',
  author: { id: 'morgan-id', displayName: 'Morgan' },
  body: 'You climb like a fridge.',
  reports: [
    commentReport({
      note: 'He always does this.',
      bodyThen: 'Said worse before.',
      reporter: { id: 'kim-id', displayName: 'Kim', avatarUrl: null },
    }),
  ],
});
const PRIVATE = /fridge|always|worse|Kim|kim-id|organ|the-uuid/;
const answer = () => ({
  data: { commentReports: { items: [item], nextCursor: null, totalCount: 1 }, resolveCommentReports: null },
  ...(server.fails ? { errors: [{ message: 'No to Kim: You climb like a fridge.' }] } : {}),
});
const client = new GraphQLClient('https://app.test/graphql', {
  fetch: async () => new Response(JSON.stringify(answer()), { headers: { 'content-type': 'application/json' } }),
});

function use<Result>(hook: () => Result) {
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
    // As in the app's query-provider.tsx.
    queryCache: new QueryCache({ onError: (error) => reportHandledError(error, { tags: { source: 'react-query' } }) }),
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queries}>{children}</QueryClientProvider>
  );
  return renderHook(hook, { wrapper }).result;
}

/** What both got, with everything they read off an error. */
function reported(): string {
  const words = [...seen.bySentry.mock.calls, ...seen.byObserve.mock.calls]
    .flat()
    .map((what) =>
      what instanceof Error ? [what.name, what.message, what.stack, what.cause, Object.entries(what)] : what,
    );
  return JSON.stringify(words);
}

beforeEach(() => {
  vi.clearAllMocks();
  setObserveRuntime({ configure: () => {}, dispatchEvents: async () => {}, reportError: seen.byObserve });
});
afterEach(cleanup);

it('has nothing of a report when the queue did not load', async () => {
  server.fails = true;
  const queue = use(() => useCommentReviewQueue(true));
  await waitFor(() => expect(queue.current.status).toBe('error'));
  // This is why: all of it is in the words of the error.
  expect(String(queue.current.error)).toMatch(PRIVATE);
  expect(seen.byObserve).toHaveBeenCalledTimes(1);
  expect(reported()).toContain('GraphQL CommentReports failed: status 200');
  expect(reported()).not.toMatch(PRIVATE);
});

it.each(['REMOVE', 'KEEP'] as const)('has nothing of a report when %s did not save', async (decision) => {
  server.fails = true;
  const decisions = use(useCommentDecisions);
  await act(async () => expect(await decisions.current.decide(item, decision)).toBe('failed'));
  expect(seen.byObserve).toHaveBeenCalledTimes(1);
  expect(reported()).toContain('GraphQL ResolveCommentReports failed: status 200');
  expect(reported()).not.toMatch(PRIVATE);
});

it('says nothing at all when it went through', async () => {
  server.fails = false;
  const decisions = use(useCommentDecisions);
  await act(async () => expect(await decisions.current.decide(item, 'KEEP')).toBeNull());
  expect(reported()).toBe('[]');
});
