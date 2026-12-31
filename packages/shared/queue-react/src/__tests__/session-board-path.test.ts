import { beforeEach, expect, it, vi } from 'vitest';
import { SET_SESSION_BOARD_ANGLE, SET_SESSION_BOARD_PATH } from '@boardsesh/graphql/operations/queue-session';
import type { Client } from '@boardsesh/graphql-client';
import { createQueueMutations } from '../create-queue-mutations';

const execute = vi.hoisted(() => vi.fn<(readClient: () => Client, operation: unknown) => Promise<void>>());
vi.mock('@boardsesh/graphql-client', () => ({ execute }));

const boardPath = 'moonboard/6/1/24,25,26,27/40';
const warmupPath = 'moonboard/6/1/24,25,26,27/25';

beforeEach(() => {
  execute.mockReset();
});

function session() {
  const live = { id: 'first' as string | null, client: {} as Client };
  const onBestEffortError = vi.fn();
  const mutations = createQueueMutations({
    getSessionId: () => live.id,
    getClient: () => live.client,
    toQueueItemInput: vi.fn(),
    getQueuePosition: () => -1,
    ensureReady: async (captured) => captured,
    onBestEffortError,
  });
  return { live, mutations, onBestEffortError };
}

it('requests a tilt without allowing a projected path to replace the stored wall', async () => {
  const { mutations } = session();
  await mutations.setSessionBoardPath(boardPath, { angleOnly: true });
  expect(SET_SESSION_BOARD_PATH).not.toContain('angleOnly');
  expect(SET_SESSION_BOARD_ANGLE).toContain('angleOnly: true');
  expect(execute.mock.calls[0][1]).toEqual({
    query: SET_SESSION_BOARD_ANGLE,
    variables: { boardPath },
  });
});

it.each(['first', 'next', null])('checks for the original session after joining (%s)', async (after) => {
  const { live, mutations } = session();
  // Even a cached join resumes asynchronously. The next socket can belong to another session.
  const pending = mutations.setSessionBoardPath(boardPath);
  live.id = after;
  await pending;

  if (after === 'first') {
    expect(execute).toHaveBeenCalledExactlyOnceWith(
      expect.any(Function),
      {
        query: SET_SESSION_BOARD_PATH,
        variables: { boardPath },
      },
      expect.objectContaining({ beforeRateLimitRetry: expect.any(Function) }),
    );
  } else {
    expect(execute).not.toHaveBeenCalled();
  }
});

it.each(['session change', 'leave', 'new angle'])('retires a rate-limited write after a %s', async (change) => {
  const { live, mutations, onBestEffortError } = session();
  const attempts: Client[] = [];
  execute.mockImplementationOnce(async (readClient) => {
    attempts.push(readClient());
    if (change === 'new angle') {
      await mutations.setSessionBoardPath(boardPath);
    } else {
      live.id = change === 'leave' ? null : 'next';
    }
    // execute reads the client again when its rate-limit wait finishes.
    attempts.push(readClient());
  });
  await mutations.setSessionBoardPath(warmupPath);
  expect(attempts).toHaveLength(1);
  expect(onBestEffortError).not.toHaveBeenCalled();
  if (change === 'new angle') {
    const [latestClient, operation] = execute.mock.calls[1];
    expect(operation).toEqual({ query: SET_SESSION_BOARD_PATH, variables: { boardPath } });
    expect(latestClient()).toBe(live.client);
  }
});

it('keeps the latest choice on a replacement client in the same session', async () => {
  const { live, mutations } = session();
  await mutations.setSessionBoardPath(boardPath);
  const [readClient] = execute.mock.calls[0];
  live.client = {} as Client;
  expect(readClient()).toBe(live.client);
});
