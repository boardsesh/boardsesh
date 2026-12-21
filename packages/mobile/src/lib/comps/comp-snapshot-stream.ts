import type { Client } from '@boardsesh/graphql-client';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations/comp-live';
import { getConnectivitySnapshot, subscribeConnectivity } from '../connectivity/connectivity-store';
import { getWsClient } from '../graphql/ws-client';
import { subscribeWsClientDisposed } from '../graphql/ws-client-lifecycle';

/** First wait before opening a stream again after it failed; doubles up to the cap. */
export const COMP_STREAM_RETRY_FIRST_MS = 2_000;
export const COMP_STREAM_RETRY_MAX_MS = 60_000;

export type CompSnapshotStreamOptions<Field extends string> = {
  query: string;
  variables: Record<string, string>;
  /** The subscription's root field, e.g. `boardComp`. */
  field: Field;
  /** A snapshot, with the phone's clock when it arrived. */
  onSnapshot: (snapshot: CompLiveSnapshot, receivedAtMs: number) => void;
  /** The server sent null and ended the stream: no comp, no access, or the flag is off. */
  onGone: () => void;
  /** The stream failed; it opens again by itself after a wait. */
  onError?: (error: Error) => void;
  /**
   * The last snapshot may be out of date: the stream is reopening (a retry, a
   * swapped client, Offline mode) or its socket dropped and graphql-ws is
   * resubscribing. The next snapshot, or `onGone`, makes it current again.
   */
  onStale?: () => void;
};

/**
 * Opens one comp snapshot stream and keeps it open: graphql-ws resubscribes
 * after a dropped socket on its own, a failed stream opens again after a
 * growing wait, Offline mode parks it, and a disposed client (sign-out, the
 * offline switch) is swapped for the new one. The server sends the current
 * snapshot as soon as a stream opens, so every reopen catches up. Returns the
 * function that closes it for good.
 */
export function openCompSnapshotStream<Field extends string>(options: CompSnapshotStreamOptions<Field>): () => void {
  let closed = false;
  let boundClient: Client | null = null;
  let releaseStream: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryDelayMs = COMP_STREAM_RETRY_FIRST_MS;
  let parkedForOfflineMode = false;
  let unbindClosed: (() => void) | null = null;

  const release = () => {
    unbindClosed?.();
    unbindClosed = null;
    releaseStream?.();
    releaseStream = null;
    boundClient = null;
    if (!closed) {
      options.onStale?.();
    }
  };

  const start = () => {
    if (closed) {
      return;
    }
    if (getConnectivitySnapshot().offlineMode) {
      parkedForOfflineMode = true;
      return;
    }
    const client = getWsClient();
    boundClient = client;
    // A dropped socket: graphql-ws reconnects and resubscribes by itself, and
    // until the server's first answer the last snapshot may be out of date.
    unbindClosed =
      typeof client.on === 'function'
        ? client.on('closed', () => {
            if (!closed && boundClient === client) {
              options.onStale?.();
            }
          })
        : null;
    releaseStream = client.subscribe<Record<Field, CompLiveSnapshot | null>>(
      { query: options.query, variables: options.variables },
      {
        next: ({ data, errors }) => {
          if (closed || boundClient !== client) {
            return;
          }
          if (errors && errors.length > 0) {
            options.onError?.(new Error(errors[0].message));
            return;
          }
          const snapshot = data?.[options.field];
          if (snapshot) {
            retryDelayMs = COMP_STREAM_RETRY_FIRST_MS;
            options.onSnapshot(snapshot, Date.now());
          } else if (data) {
            options.onGone();
          }
        },
        error: (error) => {
          if (closed || boundClient !== client) {
            return;
          }
          release();
          options.onError?.(error instanceof Error ? error : new Error('Comp stream failed'));
          retryTimer = setTimeout(() => {
            retryTimer = null;
            start();
          }, retryDelayMs);
          retryDelayMs = Math.min(retryDelayMs * 2, COMP_STREAM_RETRY_MAX_MS);
        },
        complete: () => {},
      },
    );
  };

  const unsubscribeDisposed = subscribeWsClientDisposed((disposedClient) => {
    if (closed || disposedClient !== boundClient) {
      return;
    }
    release();
    // Not inside dispose itself: sign-out is still tearing the old client down.
    retryTimer = setTimeout(() => {
      retryTimer = null;
      start();
    }, 0);
  });
  const unsubscribeConnectivity = subscribeConnectivity(() => {
    if (parkedForOfflineMode && !getConnectivitySnapshot().offlineMode) {
      parkedForOfflineMode = false;
      start();
    }
  });

  start();
  return () => {
    closed = true;
    if (retryTimer) {
      clearTimeout(retryTimer);
    }
    unsubscribeDisposed();
    unsubscribeConnectivity();
    release();
  };
}
