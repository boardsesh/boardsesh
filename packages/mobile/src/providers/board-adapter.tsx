import { offlineWriteFetch } from '../offline/offline-write-transport';
// Mobile-side wiring for `@boardsesh/board-react`. Reads platform-specific
// state (auth, queue session id) and forwards GraphQL operations through
// mobile's HTTP / WS clients. Mounted in `app/_layout.tsx` between
// QueueProvider and BoardProvider.

import { useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { randomUUID } from 'expo-crypto';
import { BoardAdapterProvider, type BoardAdapter } from '@boardsesh/board-react';
import { execute } from '@boardsesh/graphql-client';
import { CLIMB_UPDATE_RECEIPT, type ClimbUpdateReceiptResponse } from '@boardsesh/graphql/operations/new-climb-feed';
import {
  CLIMB_STATS_FOR_CLIMBS,
  type ClimbStatsForClimbsResponse,
  type SaveTickMutationResponse,
  type SaveTickMutationVariables,
} from '@boardsesh/graphql/operations';
import { useAuth } from './auth-provider';
import { useOfflineDownloadsEnabled } from './feature-flags-provider';
import { useQueueSessionId } from './queue-provider';
import { useToast } from './toast-provider';
import { getDatabaseHandle } from '../db';
import { getHttpClient } from '../lib/graphql/client';
import { requestBoardOperation } from '../lib/graphql/request-board-operation';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../lib/auth-store';
import { reportHandledError } from '../lib/error-reporting';
import { getWsClient } from '../lib/graphql/ws-client';
import { subscribeClimbStatsStream } from '../lib/climb-stats/subscribe-climb-stats-stream';
import {
  drainMutationQueue,
  isOnline,
  readSignedInUserIdOrNull,
  subscribeMutationDelivery,
  triggerSync,
} from '../offline/offline-sync-adapter';
import { mirrorWrittenClimb } from '../offline/mirror-written-climb';
import { prepareTickMirror } from '../offline/mirror-written-tick';
import { saveClimbLocal, updateClimbLocal } from '../offline/write-climb-local';
import { useSnapshotSource } from '../offline/use-snapshot-source';
import { getSetting } from '../settings';
import { notifyBootstrapMetadataChanged, notifyScopeDownloadComplete, setSyncProgress } from '../sync';
import { enqueueTickOutboxOnly, writeTickLocal } from '../hooks/use-offline-mutations';
import { updateTickLocal, hasPendingTickWrite } from '../offline/update-tick-local';
import { captureLocalWriteWindow } from '../offline/local-write-window';
import { getLocalUserId, getWriteLockSource, type GraphQLFetch } from '@boardsesh/offline-sync';
import { readTickRevisionsLocal } from '../db/queries/climb-revisions-local';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../lib/analytics';
import { errorTextForAnalytics } from '../lib/analytics-error-text';

/**
 * The saved-tick shape useSaveTick writes into its logbook cache. Identical on
 * the normal offline save and on the degraded (outbox-only) one — the tick is
 * queued either way, so the in-session UI must not be able to tell them apart.
 */
function toSavedTickShape(
  input: SaveTickMutationVariables['input'],
  tickUuid: string,
): SaveTickMutationResponse['saveTick'] {
  return {
    uuid: tickUuid,
    climbUuid: input.climbUuid,
    angle: input.angle,
    isMirror: input.isMirror,
    status: input.status,
    attemptCount: input.attemptCount,
    quality: input.quality ?? null,
    difficulty: input.difficulty ?? null,
    comment: input.comment,
    climbedAt: input.climbedAt,
  };
}

const NO_TICK_REVISIONS: ReadonlyMap<string, number | null> = new Map();

/**
 * Which climb version each of the climber's own ticks on these climbs was
 * logged on, from the phone's copy of the ticks (#6023). `GetTicks` cannot
 * carry the field while the screenshot fixtures pin its text, so the shared
 * logbook joins this map onto the server's rows by tick uuid.
 *
 * A tick uuid is unique across accounts, so a row a failed sign-out wipe left
 * behind can never match a tick the server just returned for this climber.
 * The owner predicate is kept anyway, as on every local tick read.
 */
async function readLocalTickRevisions(
  boardType: string,
  climbUuids: string[],
): Promise<ReadonlyMap<string, number | null>> {
  const db = getDatabaseHandle();
  if (!db) {
    return NO_TICK_REVISIONS;
  }
  return readTickRevisionsLocal(db, boardType, climbUuids, await getLocalUserId(db));
}

export function BoardAdapterWrapper({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const offlineEnabled = useOfflineDownloadsEnabled();
  const { sessionId } = useQueueSessionId();
  const { showToast } = useToast();
  // Pure env read (a build-time manifest URL), so it is stable across renders
  // and safe as a dependency of the adapter memo below.
  const snapshotSource = useSnapshotSource();
  const { t } = useTranslation('climbs');

  // sessionId lives behind a ref so `resolveActiveSessionId` always returns
  // the latest value at mutation time, without re-rendering the adapter on
  // every queue update (which would churn the context value).
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  // showToast and t change identity whenever the toast provider or i18n
  // locale re-renders. Reading them at call time via a ref keeps the
  // adapter's context value stable (so subtree consumers don't re-render
  // on every locale flip) while still picking up the latest references.
  const showErrorRef = useRef<BoardAdapter['showError']>(undefined);
  showErrorRef.current = (reason) => {
    if (reason === 'localClimbRefreshFailed') {
      showToast(t('createClimbForm.alerts.localRefreshFailed'), 'error');
      return;
    }
    // Both reasons share the same fallback copy on mobile today. Switch
    // here if/when reason-specific messages are needed.
    showToast(t('createClimbForm.alerts.saveFailedFallback'), 'error');
  };

  const adapter = useMemo<BoardAdapter>(
    () => ({
      isAuthenticated,
      isAuthLoading: isLoading,
      executeHttp: requestBoardOperation,
      executeWs: (operation, options) => {
        if (!options) {
          return execute(getWsClient, operation);
        }
        const { authEpoch, ...executeOptions } = options;
        return execute(
          () => {
            if (authEpoch !== undefined && !isAuthCredentialGenerationCurrent(authEpoch)) {
              throw new Error('Account changed while saving climb');
            }
            return getWsClient();
          },
          operation,
          executeOptions,
        );
      },
      readClimbUpdateReceipt: async (variables, signal) => {
        const { climbUpdateReceipt } = await getHttpClient().request<ClimbUpdateReceiptResponse>({
          document: CLIMB_UPDATE_RECEIPT,
          variables,
          signal,
        });
        return climbUpdateReceipt;
      },
      afterClimbWrite: mirrorWrittenClimb,
      prepareTickMirror: !offlineEnabled
        ? undefined
        : async (uuid, generation, queryClient) => {
            const db = getDatabaseHandle();
            return db
              ? prepareTickMirror(db, uuid, generation, readSignedInUserIdOrNull, offlineWriteFetch, queryClient)
              : undefined;
          },
      saveClimbOffline: !offlineEnabled
        ? undefined
        : async (input, { queryClient }) => {
            const db = getDatabaseHandle();
            if (!db) {
              return null;
            }
            const saved = await saveClimbLocal(db, input);
            if (saved) {
              const graphqlFetch: GraphQLFetch = offlineWriteFetch;
              triggerSync(
                db,
                queryClient,
                graphqlFetch,
                () => getSetting('syncEnabledBoards'),
                () => drainMutationQueue(db, queryClient, graphqlFetch),
                { snapshotSource },
              );
            }
            return saved;
          },
      updateClimbOffline: !offlineEnabled
        ? undefined
        : async (input, { queryClient }) => {
            const db = getDatabaseHandle();
            if (!db) {
              return null;
            }
            const saved = await updateClimbLocal(db, input);
            if (saved) {
              const graphqlFetch: GraphQLFetch = offlineWriteFetch;
              triggerSync(
                db,
                queryClient,
                graphqlFetch,
                () => getSetting('syncEnabledBoards'),
                () => drainMutationQueue(db, queryClient, graphqlFetch),
                { snapshotSource },
              );
            }
            return saved;
          },
      resolveActiveSessionId: () => sessionIdRef.current,
      captureAuthEpoch: captureAuthCredentialGeneration,
      isAuthEpochCurrent: isAuthCredentialGenerationCurrent,
      supportsClimbStatsOptimism: true,
      fetchClimbStatsForClimbs: async (boardType, climbUuids) => {
        const response = await getHttpClient().request<ClimbStatsForClimbsResponse>(CLIMB_STATS_FOR_CLIMBS, {
          boardName: boardType,
          climbUuids,
        });
        return response.climbStatsForClimbs;
      },
      subscribeClimbStats: subscribeClimbStatsStream,
      subscribeOfflineMutationDelivery: subscribeMutationDelivery,
      readLocalTickRevisions,
      scheduleTask: (callback, delayMs) => {
        const timer = setTimeout(callback, delayMs);
        return () => clearTimeout(timer);
      },
      updateTickOffline: !offlineEnabled
        ? undefined
        : async (variables, queryClient) => {
            const db = getDatabaseHandle();
            if (!db) {
              return null;
            }
            const writeWindow = captureLocalWriteWindow();
            // An edit of an undelivered create/update must follow it even if the
            // device has just come back online.
            const useQueue = !isOnline() || (await hasPendingTickWrite(db, variables.uuid));
            writeWindow.assertCurrent();
            if (!useQueue) {
              return null;
            }
            const owner = await readSignedInUserIdOrNull();
            writeWindow.assertCurrent();
            if (!owner) {
              throw new Error('Account unavailable while editing a tick');
            }
            const edited = await updateTickLocal(db, owner, variables, writeWindow);
            writeWindow.assertCurrent();
            if (edited) {
              const drain = () => drainMutationQueue(db, queryClient, offlineWriteFetch);
              triggerSync(db, queryClient, offlineWriteFetch, () => getSetting('syncEnabledBoards'), drain, {
                onProgress: setSyncProgress,
                onBootstrapMetadataChanged: notifyBootstrapMetadataChanged,
                onScopeDownloadComplete: notifyScopeDownloadComplete,
                snapshotSource,
              });
            }
            return edited;
          },
      // Undefined when the offline flag is off: useSaveTick optional-chains it
      // and falls through to the direct network save — pre-offline behavior.
      saveTickOffline: !offlineEnabled
        ? undefined
        : async (variables, { queryClient }) => {
            const db = getDatabaseHandle();
            if (!db) {
              return null;
            }

            // Drain, then pull — not a bare drain: the server grades the
            // board_climb_stats row for the tick's angle as the mutation lands,
            // and on a downloaded board only the pull brings it into SQLite and
            // refreshes ['infiniteSearchClimbs'] (#4798). runSync is
            // single-flight with one queued re-run, so bursts collapse. Uses
            // the offline-sync client: it carries the hard request deadline,
            // and a hung fetch would otherwise hold runSync's latch for the
            // process lifetime. Failures surface via warnCycleError. If another
            // drain holds the drainer latch the pull may read the pre-grade
            // row; the next cycle repairs it. snapshotSource is mandatory —
            // without it the pull paged-crawls an undownloaded scope and
            // disqualifies its snapshot path for good.
            const syncFetch: GraphQLFetch = offlineWriteFetch;
            const drainQueue = () => drainMutationQueue(db, queryClient, syncFetch);
            const startSyncCycle = () => {
              triggerSync(db, queryClient, syncFetch, () => getSetting('syncEnabledBoards'), drainQueue, {
                onProgress: setSyncProgress,
                onBootstrapMetadataChanged: notifyBootstrapMetadataChanged,
                onScopeDownloadComplete: notifyScopeDownloadComplete,
                snapshotSource,
              });
            };

            const tickUuid = variables.input.uuid ?? randomUUID();
            // Stamp the id EVERY delivery path will carry, before the first
            // write. The server's saveTick dedupes on SaveTickInput.uuid and
            // returns the existing row for a repeat, so the local write, the
            // queued replay and useSaveTick's network fall-through all resolve
            // to one tick. Without it, a transaction that committed its outbox
            // row and still threw (a SQLITE_BUSY surfacing at COMMIT) would
            // queue the send AND post a second, differently-identified one.
            variables.input.uuid = tickUuid;
            // The fallback shares the original deadline and account. In
            // particular, returning null after sign-out would let useSaveTick
            // post this tick with the replacement account's credentials.
            const writeWindow = captureLocalWriteWindow();
            try {
              await writeTickLocal(db, variables.input, tickUuid, writeWindow);
            } catch (error) {
              writeWindow.assertCurrent();
              // The retry ladder is spent. Try the strictly smaller write: the
              // outbox row alone. A queued mutation replays from its payload, so
              // that row is enough for the send to reach the server — the local
              // `boardsesh_ticks` row only serves LOCAL reads.
              //
              // What the user gives up when this branch wins: no local tick row,
              // so (a) the "waiting to sync" badge does not light on that climb,
              // and (b) if the app is killed while still offline, the tick is
              // missing from the local logbook until the drain lands it and the
              // pull brings the server row back down. Both are strictly better
              // than losing the send, and both self-heal.
              const wasOffline = !isOnline();
              const lockSource = getWriteLockSource(error);
              const isLockError = lockSource !== null;
              let queued = false;
              let fallbackError: unknown = null;
              if (Date.now() < writeWindow.deadlineMs) {
                try {
                  await enqueueTickOutboxOnly(db, variables.input, tickUuid, writeWindow);
                  queued = true;
                } catch (caught) {
                  fallbackError = caught;
                  if (__DEV__) {
                    console.warn('[BoardAdapter] outbox-only tick fallback failed:', caught);
                  }
                }
              }
              writeWindow.assertCurrent();

              // A fall-through records a routing decision. It cannot tell us
              // whether a commit or the later network save succeeded.
              // Keep writer deadlines separate from native SQLite lock errors.
              // The reported error object and the `kind` tag are
              // the ORIGINAL ones on purpose, so the existing 90-day Sentry trend
              // stays comparable and does not fork on this change.
              const fallbackErrorMessage = () => {
                if (fallbackError === null) {
                  return null;
                }
                if (fallbackError instanceof Error) {
                  return fallbackError.message;
                }
                return typeof fallbackError === 'string' ? fallbackError : 'Tick fallback failed';
              };
              reportHandledError(error, {
                tags: {
                  source: 'offline-sync',
                  kind: 'tick-local-write',
                  was_offline: wasOffline,
                  is_lock_error: isLockError,
                  lock_source: lockSource ?? 'none',
                  outcome: queued ? 'queued' : 'fell_through',
                },
                extra: {
                  errorMessage: error instanceof Error ? error.message : String(error),
                  fallbackErrorMessage: fallbackErrorMessage(),
                },
              });
              // Exactly one per failed local write, on both exits.
              track(SHARED_EVENTS.OfflineTickLocalWriteFailed, {
                isLockError,
                lockSource,
                wasOffline,
                error: errorTextForAnalytics(error),
                outcome: queued ? 'queued' : 'fell_through',
              });

              // Queueing unconfirmed: the direct save carries the same uuid.
              if (!queued) {
                return null;
              }

              // The opinion query reads pending payloads even without a tick mirror.
              void queryClient.invalidateQueries({
                queryKey: ['localTicks', variables.input.climbUuid, variables.input.boardType, 'opinion'],
              });
              startSyncCycle();
              return toSavedTickShape(variables.input, tickUuid);
            }
            writeWindow.assertCurrent();
            // Wake the "waiting to sync" badge immediately: its query caches with
            // staleTime Infinity and the drainer (its usual invalidator) no-ops
            // while offline — without this, an offline tick looks lost.
            void queryClient.invalidateQueries({ queryKey: ['localTicks', variables.input.climbUuid] });
            void queryClient.invalidateQueries({ queryKey: ['localTicks', 'list'] });
            // Home's This week card and projects shelf read the same rows; offline, nothing drains to refresh them.
            void queryClient.invalidateQueries({ queryKey: ['localTicks', 'activity'] });
            void queryClient.invalidateQueries({ queryKey: ['localTicks', 'climbLater'] }); // A send takes the climb off.
            startSyncCycle();

            return toSavedTickShape(variables.input, tickUuid);
          },
      // Mobile has no IndexedDB tick-draft store, so onTickSaved is omitted.
      showError: (reason) => showErrorRef.current?.(reason),
    }),
    [isAuthenticated, isLoading, offlineEnabled, snapshotSource],
  );

  return <BoardAdapterProvider value={adapter}>{children}</BoardAdapterProvider>;
}
