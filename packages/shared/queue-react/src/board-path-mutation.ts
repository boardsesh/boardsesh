import { SET_SESSION_BOARD_ANGLE, SET_SESSION_BOARD_PATH } from '@boardsesh/graphql/operations/queue-session';
import { execute, type Client } from '@boardsesh/graphql-client';
import type { QueueMutationsDeps } from './create-queue-mutations';

export type BoardPathOptions = {
  /** A tilt must not replace the stored wall with the viewer's projected path. */
  angleOnly?: boolean;
  /** The socket may have changed rooms before local session state catches up. */
  isCurrent?: () => boolean;
};

type BoardPathDependencies = Pick<
  QueueMutationsDeps<unknown>,
  'getClient' | 'getSessionId' | 'onRateLimited' | 'onBestEffortError'
> & {
  resolveCurrent: () => Promise<{ client: Client; sessionId: string } | null>;
};

/** A board path is written to the room bound to the socket, so joining and
 * validating the original room must happen on each attempt, even after backoff. */
export function createBoardPathMutation({
  getClient,
  getSessionId,
  resolveCurrent,
  onRateLimited,
  onBestEffortError,
}: BoardPathDependencies) {
  let revision = 0;
  return async (boardPath: string, options?: BoardPathOptions) => {
    const request = ++revision;
    const sessionId = getSessionId();
    const isCurrent = () => revision === request && sessionId === getSessionId() && options?.isCurrent?.() !== false;
    if (!sessionId || !isCurrent()) {
      return;
    }
    const ready = await resolveCurrent();
    if (!ready || ready.sessionId !== sessionId || !isCurrent()) {
      return;
    }
    const readClient = () => {
      const client = isCurrent() ? getClient() : null;
      if (!client) {
        throw new Error('Session board path no longer available');
      }
      return client;
    };
    try {
      await execute(
        readClient,
        { query: options?.angleOnly ? SET_SESSION_BOARD_ANGLE : SET_SESSION_BOARD_PATH, variables: { boardPath } },
        {
          onRateLimited,
          beforeRateLimitRetry: async () => {
            if (!isCurrent() || (await resolveCurrent())?.sessionId !== sessionId) {
              throw new Error('Session board path no longer available');
            }
          },
        },
      );
    } catch (error) {
      if (isCurrent()) {
        onBestEffortError?.('setSessionBoardPath', error);
      }
    }
  };
}
