import { isReleasedQuantumConfig } from '@boardsesh/board-constants/quantum';
import { clearActivePartnerWorkout, rememberPartnerWorkout } from '../../lib/pending-workout-store';
import { rememberIntegrationSessionEnd } from '../../lib/integrations/session-finalization-events';
import { useCallback, useContext, useRef } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { parseBoardPath } from '@boardsesh/board-config';
import { buildSessionBoardPath } from '../../lib/boards/session-board-path';
import { execute } from '@boardsesh/graphql-client';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { LEAVE_SESSION } from '@boardsesh/graphql/operations/queue-session';
import type { ClimbQueueItem, PlaylistSuggestionSource, QueueAction, QueueState } from '@boardsesh/queue';
import type { SessionSummary, UserBoard } from '@boardsesh/shared-schema';
import { getHttpClient } from '../../lib/graphql/client';
import { getStoredActiveBoard } from '../../lib/active-board-store';
import { getActiveBoardWriteGeneration } from '../../lib/graphql/use-active-board';
import { getWsClient } from '../../lib/graphql/ws-client';
import { clampSyncedQueue } from './now-slot-server';
import {
  CREATE_SESSION,
  CREATE_PARTNER_WORKOUT_SESSION,
  END_SESSION,
  type CreateSessionMutationResponse,
  type EndSessionMutationResponse,
} from '../../lib/graphql/operations';
import { getDeviceTimezone } from '../../lib/device-timezone';
import {
  clearStoredCreatedSessionId,
  clearStoredSessionId,
  setStoredCreatedSessionId,
  setStoredSessionId,
  setStoredSessionVisibility,
} from '../../lib/session-store';
import { clearStoredQueueSnapshot } from '../../lib/queue-snapshot-store';
import { seedEndedSessionCaches } from '../../lib/session-end-cache';
import { track } from '../../lib/analytics';
import { reportError, reportHandledError } from '../../lib/error-reporting';
import { extractGraphqlMessage, isGraphqlRateLimitedError } from '../../lib/graphql/extract-error-message';
import { getCredentialGeneration } from '../../lib/privacy/privacy-cache';
import { toClimbQueueItem } from '../../lib/queue-conversion';
import type { ToastVariant } from '../../components/Toast';
import type { EndSessionOptions, StartSessionConfig } from './queue-contexts';

type JoinSessionOptions = {
  boardPath: string;
  expectedBoardPath?: string;
  userBoard: UserBoard;
  isOperationCurrent?: () => boolean;
};

export type ConfirmedSessionJoin = {
  sessionId: string;
  boardPath: string;
  expectedBoardPath: string;
  isOperationCurrent: () => boolean;
};

type UseSessionCommandsParams = {
  showToast: (message: string, variant?: ToastVariant, duration?: number) => void;
  t: (key: string) => string;
  stateRef: React.RefObject<QueueState>;
  ensureJoined: (sessionIdToJoin: string) => Promise<unknown>;
  joinConfirmedSession?: (request: ConfirmedSessionJoin, commit: () => Promise<boolean>) => Promise<boolean>;
  /** `mutations.setQueue` — the party-sync seed used by createSessionWithConfig. */
  setQueueMutation: (
    queue: ClimbQueueItem[],
    currentClimbQueueItem?: ClimbQueueItem | null,
    historyCount?: number | null,
  ) => Promise<void>;
  /** F3 now-slot mode as last set (the join ran the probe); picks the seed clamp. */
  nowSlotModeRef: React.RefObject<boolean>;
  /**
   * Holds the id of a session whose local-queue seed threw. Set here on seed
   * failure and read by useSessionRealtime, which then refuses to let the empty
   * room's FullSync wipe the live queue and re-seeds instead (#3878). Cleared at
   * the clearSession teardown boundary.
   */
  seedFailedSessionIdRef: React.RefObject<string | null>;
  setSessionId: React.Dispatch<React.SetStateAction<string | null>>;
  sessionIdRef: React.RefObject<string | null>;
  authenticatedUserIdRef?: React.RefObject<string | null>;
  /** Starts a fresh playlist-send lane before the active room changes. */
  onSessionContextChanging: () => void;
  beginSessionLeave?: () => () => void;
  beginClearingSavedSession?: () => () => void;
  dispatch: React.Dispatch<QueueAction>;
  setPlaylistSuggestionSourceState: React.Dispatch<React.SetStateAction<PlaylistSuggestionSource | null>>;
  /** Raw active-board setter (useSetActiveBoard), NOT the ref-wrapped one. */
  setActiveBoard: (board: UserBoard, isOperationCurrent?: () => boolean) => Promise<boolean>;
  /** Shared with the session-realtime SessionEnded handler; owned by the provider. */
  locallyEndingSessionIdRef: React.RefObject<string | null>;
  suppressedRemoteEndSessionIdRef: React.RefObject<string | null>;
};

type SessionCommands = {
  createSessionWithConfig: (config?: StartSessionConfig) => Promise<string | null>;
  joinSession: (sessionId: string, opts: JoinSessionOptions) => Promise<boolean>;
  endSession: (options?: EndSessionOptions) => Promise<SessionSummary | null>;
  clearSession: (options?: { notifyServer?: boolean; isOperationCurrent?: () => boolean }) => Promise<void>;
};

/**
 * The explicit session-lifecycle commands: create (Start button), join
 * (party mode), end, and clear (local teardown). `sessionCreationRef` is owned
 * internally (only createSessionWithConfig reads it); the leave-guard refs are
 * provider-owned shared state passed in.
 */
export function useSessionCommands({
  showToast,
  t,
  stateRef,
  ensureJoined,
  joinConfirmedSession,
  setQueueMutation,
  nowSlotModeRef,
  seedFailedSessionIdRef,
  setSessionId,
  sessionIdRef,
  authenticatedUserIdRef,
  onSessionContextChanging,
  beginSessionLeave,
  beginClearingSavedSession,
  dispatch,
  setPlaylistSuggestionSourceState,
  setActiveBoard,
  locallyEndingSessionIdRef,
  suppressedRemoteEndSessionIdRef,
}: UseSessionCommandsParams): SessionCommands {
  // Single-flight + coalesce guard for concurrent Start taps. Only this callback
  // reads it, so it lives here rather than in the provider body.
  const sessionCreationRef = useRef<Promise<string | null> | null>(null);
  // Read off the context directly (as useSessionRealtime does) so the hook
  // still renders without a QueryClientProvider; endSession then skips the
  // summary cache write.
  const queryClient = useContext(QueryClientContext);
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const boardVisibilityRef = useRef(isBoardConfigVisible);
  boardVisibilityRef.current = isBoardConfigVisible;

  // Explicit session creation — the Start button (PreSessionView) and nothing
  // else. Sessions are never created lazily: the solo queue lives locally
  // (queue-snapshot-store) until the user starts or joins one, matching web.
  const createSessionWithConfig = useCallback(
    async (config?: StartSessionConfig): Promise<string | null> => {
      if (sessionIdRef.current) {
        return config?.appWorkoutSeed ? null : sessionIdRef.current;
      }
      if (sessionCreationRef.current) {
        return config?.appWorkoutSeed ? null : sessionCreationRef.current;
      }

      const createPromise = (async () => {
        const initialSessionId = sessionIdRef.current;
        const credentialGeneration = getCredentialGeneration();
        const accountId = authenticatedUserIdRef?.current;
        const boardGeneration = getActiveBoardWriteGeneration();
        const isPartnerScopeCurrent = () =>
          !config?.appWorkoutSeed ||
          (credentialGeneration === getCredentialGeneration() &&
            getActiveBoardWriteGeneration() === boardGeneration &&
            sessionIdRef.current === initialSessionId);
        const activeBoard = await getStoredActiveBoard();
        if (!isPartnerScopeCurrent()) {
          return null;
        }
        if (!activeBoard || !boardVisibilityRef.current(activeBoard)) {
          // The Start button is gated on the React Query copy of the active board;
          // if the stored board is somehow missing, fail loudly so the user knows
          // to pick a board instead of tapping into a silent no-op.
          showToast(t('mobile.queue.noBoardSelected'), 'error');
          return null;
        }

        const boardPath = buildSessionBoardPath(activeBoard);

        try {
          const response = await getHttpClient().request<CreateSessionMutationResponse>(
            config?.appWorkoutSeed ? CREATE_PARTNER_WORKOUT_SESSION : CREATE_SESSION,
            {
              input: {
                boardPath,
                ...(config?.appWorkoutId ? { appWorkoutId: config.appWorkoutId } : {}),
                ...(config?.appWorkoutSeed ? { appWorkoutSeed: config.appWorkoutSeed } : {}),
                latitude: 0,
                longitude: 0,
                discoverable: config?.discoverable ?? false,
                ...(config?.name ? { name: config.name } : {}),
                ...(config?.audience ? { audience: config.audience } : {}),
                ...(config?.goal ? { goal: config.goal } : {}),
                ...(config?.color ? { color: config.color } : {}),
                ...(config?.isPermanent ? { isPermanent: config.isPermanent } : {}),
                // Absent means public server-side. Sending the key only for a
                // private session keeps the default Start input identical to what
                // older backends accept.
                ...(config?.isPublic === false ? { isPublic: false } : {}),
              },
            },
          );
          const newId = response.createSession.id;
          if (config?.appWorkoutId && credentialGeneration === getCredentialGeneration()) {
            // The server committed even if the climber switched room during the request.
            await rememberPartnerWorkout(newId, config.appWorkoutId);
          }
          if (!isPartnerScopeCurrent()) {
            return null;
          }
          const winningQueue = config?.appWorkoutSeed ? response.createSession.queueState : null;
          if (config?.appWorkoutSeed && !winningQueue) {
            throw new Error('Partner session response omitted its committed queue');
          }
          const winningItems = winningQueue?.queue.map(toClimbQueueItem);
          const winningCurrent = winningQueue?.currentClimbQueueItem
            ? toClimbQueueItem(winningQueue.currentClimbQueueItem)
            : null;
          // Partner Start remains retryable until all awaited storage work has
          // completed. A concurrent join must retain its own session context.
          if (!config?.appWorkoutSeed) {
            if (sessionIdRef.current !== newId) {
              onSessionContextChanging();
            }
            sessionIdRef.current = newId;
          }
          await setStoredSessionId(newId);
          if (!isPartnerScopeCurrent()) {
            return null;
          }
          // Device provenance: this phone STARTED the party, as opposed to
          // joining one. The in-session exit UI leads with End here and with
          // Leave everywhere else, which is the whole point of #3502 — the
          // same climber's second phone has no way to know it's the second
          // phone from the roster alone (see session-store.ts for why).
          // Best-effort for the session itself. Quantum lighting fails closed
          // if this phone could not record its start provenance.
          try {
            await setStoredCreatedSessionId(newId);
            // A partner workout Start can return an existing shared session ID
            // on either phone. It carries no witness that this device created it.
            if (
              !config?.appWorkoutId &&
              !config?.appWorkoutSeed &&
              accountId &&
              activeBoard.boardType === 'quantum' &&
              isReleasedQuantumConfig(activeBoard.layoutId, activeBoard.sizeId)
            ) {
              const { rememberStartedQuantumSessionPlayer } =
                await import('../../lib/ble/quantum-layer-identity-store');
              await rememberStartedQuantumSessionPlayer(
                { sessionId: newId, accountId },
                () =>
                  credentialGeneration === getCredentialGeneration() &&
                  accountId === authenticatedUserIdRef?.current &&
                  sessionIdRef.current === newId,
              );
            }
          } catch (provenanceError) {
            if (__DEV__) {
              console.warn('[queue] created-session provenance write failed', provenanceError);
            }
          }
          if (!isPartnerScopeCurrent()) {
            return null;
          }
          // What the creator chose, so the in-session switch can show it while
          // the `session` query still returns null (empty roster right after
          // Start). Best-effort like the provenance above: losing it only hides
          // the switch until the server can answer.
          try {
            await setStoredSessionVisibility(
              newId,
              config?.appWorkoutSeed ? response.createSession.isPublic : config?.isPublic !== false,
            );
          } catch (visibilityError) {
            if (__DEV__) {
              console.warn('[queue] session visibility write failed', visibilityError);
            }
          }
          if (!isPartnerScopeCurrent()) {
            return null;
          }
          // Seed the session with the locally-built queue BEFORE setSessionId
          // mounts the queueUpdates subscription — the subscription's FullSync
          // for an empty room would wipe the local queue via INITIAL_QUEUE_DATA.
          // SET_QUEUE is connection-scoped, so JOIN first (the subscription
          // effect's later eager ensureJoined hits the tracker cache).
          const { queue, currentClimbQueueItem, historyCount } = stateRef.current;
          if (config?.appWorkoutSeed) {
            // The server won the initial preview and solo seed atomically. A retry
            // must hydrate that winner and never seed/append this render's preview.
            if (!winningQueue || !winningItems) {
              throw new Error('Partner queue was not validated');
            }
            try {
              await clearStoredQueueSnapshot();
            } catch (cleanupError) {
              // The SQL seed already owns the queue; local cleanup cannot undo
              // a committed Start or leave its session ref half-installed.
              reportHandledError(cleanupError, { tags: { source: 'startSessionSeedCleanup' } });
            }
            if (!isPartnerScopeCurrent()) {
              return null;
            }
            onSessionContextChanging();
            sessionIdRef.current = newId;
            dispatch({
              type: 'INITIAL_QUEUE_DATA',
              serverSequence: winningQueue.sequence,
              payload: {
                sessionId: newId,
                queue: winningItems,
                currentClimbQueueItem: winningCurrent,
                historyCount: winningQueue.historyCount ?? null,
              },
            });
          } else if (queue.length > 0 || currentClimbQueueItem) {
            try {
              await ensureJoined(newId);
              // Clamped like the local setQueue (#6673): the queue can pass the
              // cap one track swipe at a time, and `Mutation.setQueue` throws on
              // a longer payload, which would leave the room empty. The FullSync
              // that follows brings the local queue down to the same window.
              // The join above ran the F3 server probe, so the clamp follows it
              // (501 in now-slot mode, 500 in legacy) and the solo line goes up
              // with the seed.
              const seedPayload = clampSyncedQueue(queue, currentClimbQueueItem, historyCount, nowSlotModeRef.current);
              await setQueueMutation(seedPayload.queue, currentClimbQueueItem ?? undefined, seedPayload.historyCount);
              // Queue ownership moved to the session — drop the local snapshot
              // so a stale copy can't resurrect after the session ends. Only on
              // a successful seed: if seeding failed, the snapshot is the sole
              // surviving copy and a relaunch can still recover the queue.
              await clearStoredQueueSnapshot();
            } catch (seedError) {
              // The seed never landed server-side, so the room is empty while
              // the local queue is the truth. Flag it BEFORE setSessionId mounts
              // the subscription: its empty-room FullSync would otherwise wipe
              // the live queue via INITIAL_QUEUE_DATA. useSessionRealtime reads
              // this ref, skips that FullSync, and re-seeds instead (#3878). The
              // local snapshot is untouched (clearStoredQueueSnapshot only runs
              // on success above), so a relaunch can still recover regardless.
              seedFailedSessionIdRef.current = newId;
              if (__DEV__) {
                console.warn('[queue] session queue seed failed', seedError);
              }
              reportHandledError(seedError, { tags: { source: 'startSessionSeed' } });
            }
          }
          setSessionId(newId);
          track(SHARED_EVENTS.SessionStarted, {
            boardName: activeBoard.boardType,
            hasGoal: !!config?.goal,
            isDiscoverable: config?.discoverable ?? false,
          });
          return newId;
        } catch (error) {
          if (config?.appWorkoutId) {
            const errors = (
              error as { response?: { errors?: { extensions?: { reason?: string; code?: string } }[] } } | null
            )?.response?.errors;
            if (errors?.some((entry) => entry.extensions?.reason === 'APP_WORKOUT_PERMANENT_SESSION')) {
              showToast(t('partnerWorkouts.personalSessionRequired'), 'error');
              return null;
            }
            // The card refetches expected workout conflicts and offers Resume
            // for a previous committed Start rather than treating it as a crash.
            if (
              errors?.some((entry) =>
                ['CONFLICT', 'NOT_FOUND', 'BAD_USER_INPUT'].includes(entry.extensions?.code ?? ''),
              )
            ) {
              return null;
            }
          }
          if (isGraphqlRateLimitedError(error)) {
            showToast(t('mobile.queue.rateLimited'), 'error');
            return null;
          }
          // Production masks the GraphQL message to "Unexpected error", but the
          // graphql-request ClientError still carries the HTTP status — so error
          // reporting can distinguish network-down from a 4xx/5xx from a masked
          // server throw. Capture it with boardPath context; the backend captures
          // the unmasked cause for the same request (see createSession resolver).
          const httpStatus =
            error && typeof error === 'object' && 'response' in error
              ? ((error as { response?: { status?: number } }).response?.status ?? null)
              : null;
          reportError(error, {
            tags: { source: 'createSession' },
            extra: {
              boardPath,
              httpStatus,
              discoverable: config?.discoverable ?? false,
              isPublic: config?.isPublic !== false,
            },
          });
          // Against a local backend (dev) errors aren't masked, so surface the
          // real server message to speed up diagnosis; shipped builds keep the
          // friendly fallback.
          const devMessage = __DEV__ ? extractGraphqlMessage(error) : null;
          showToast(devMessage ?? t('mobile.queue.sessionCreateError'), 'error');
          return null;
        }
      })();

      sessionCreationRef.current = createPromise;
      try {
        return await createPromise;
      } finally {
        // Includes board lookup failures and early scope/missing-board returns.
        if (sessionCreationRef.current === createPromise) {
          sessionCreationRef.current = null;
        }
      }
    },
    [authenticatedUserIdRef, ensureJoined, onSessionContextChanging, setQueueMutation, showToast, t],
  );

  const clearSession = useCallback(
    async (options?: { notifyServer?: boolean; isOperationCurrent?: () => boolean }) => {
      const sessionToClear = sessionIdRef.current;
      const activeBoardGeneration = getActiveBoardWriteGeneration();
      if (options?.isOperationCurrent?.() === false) {
        return;
      }
      // This callback only resets the mutation lane. Solo queues also have
      // pending content writes, so invalidate them before LEAVE can await I/O.
      onSessionContextChanging();
      // When the user intentionally leaves a session (switching into another via
      // the join-confirm dialog), tell the backend so peers see them leave NOW —
      // the driver/presence release shouldn't wait on the 60s disconnect grace
      // timer. Best-effort and BEFORE we reset local state, so the WS registration
      // for the old session is still alive: a failed/timed-out leave degrades to
      // the prior disconnect-grace behavior. Default false keeps every other
      // caller (remote SessionEnded, endSession) unchanged. Mirrors web's
      // sendLeaveOnCleanup in use-session-lifecycle.ts.
      if (options?.notifyServer && sessionIdRef.current) {
        const settleLeave = beginSessionLeave?.();
        try {
          await execute(getWsClient, { query: LEAVE_SESSION }, 5000);
        } catch (error) {
          if (__DEV__) {
            console.warn('[queue] leaveSession on switch failed', error);
          }
        } finally {
          settleLeave?.();
        }
      }
      // A new room or board selected while LEAVE was in flight owns the state
      // now; an old removal must not clear that newer selection.
      if (
        options?.isOperationCurrent?.() === false ||
        sessionIdRef.current !== sessionToClear ||
        getActiveBoardWriteGeneration() !== activeBoardGeneration
      ) {
        return;
      }
      const markSavedSessionCleared = beginClearingSavedSession?.();
      const snapshotRemoval = clearStoredQueueSnapshot();
      if (sessionToClear) {
        void clearActivePartnerWorkout(sessionToClear).catch((error: unknown) => {
          reportHandledError(error, { tags: { source: 'partner-workout', op: 'clear-session' } });
        });
      }
      // Any pending seed-failure guard belongs to the session we're tearing down
      // (it's keyed by id, so a stale value can't match the next session anyway —
      // this just keeps the ref tidy).
      seedFailedSessionIdRef.current = null;
      sessionIdRef.current = null;
      setSessionId(null);
      dispatch({
        type: 'INITIAL_QUEUE_DATA',
        payload: { queue: [], currentClimbQueueItem: null },
      });
      setPlaylistSuggestionSourceState(null);
      // Await removal instead of relying on the debounced solo save: an
      // immediate relaunch after deleting a board must not restore its climb.
      await snapshotRemoval;
      // Teardown assigned null above; any non-null room now belongs to a
      // newer join, even if it happens to reuse the old room ID.
      if (sessionIdRef.current !== null || getActiveBoardWriteGeneration() !== activeBoardGeneration) {
        return;
      }
      // Enqueue both removals before yielding. Session-store serializes them
      // with new joins/starts, so a newer session's persisted identity wins.
      await Promise.all([clearStoredSessionId(), clearStoredCreatedSessionId()]);
      if (sessionIdRef.current === null) {
        markSavedSessionCleared?.();
      }
    },
    [beginClearingSavedSession, beginSessionLeave, onSessionContextChanging],
  );

  const endSession = useCallback(
    async (options?: EndSessionOptions): Promise<SessionSummary | null> => {
      const currentSessionId = sessionIdRef.current;
      if (!currentSessionId) {
        return null;
      }
      const credentialGeneration = getCredentialGeneration();
      const isOperationCurrent = () =>
        credentialGeneration === getCredentialGeneration() && sessionIdRef.current === currentSessionId;

      // Trim the optional recap and send it only when there's something left — an
      // empty field must behave exactly like ending without a recap.
      const trimmedNotes = options?.notes?.trim() ?? '';
      let endedOnServer = false;

      try {
        locallyEndingSessionIdRef.current = currentSessionId;
        // After the ref, so a remote SessionEnded arriving during the wait is
        // suppressed exactly as one arriving during the mutation is.
        if (options?.beforeEnd) {
          try {
            await options.beforeEnd(currentSessionId);
          } catch (error) {
            reportHandledError(error, { tags: { source: 'endSession', kind: 'before-end' } });
          }
        }
        if (!isOperationCurrent()) {
          return null;
        }
        const response = await getHttpClient().request<EndSessionMutationResponse>(END_SESSION, {
          sessionId: currentSessionId,
          // Device IANA zone so the backend can export wall-clock local times
          // to platforms like Strava.
          timezone: getDeviceTimezone(),
          ...(trimmedNotes ? { notes: trimmedNotes } : {}),
        });
        if (!isOperationCurrent()) {
          return null;
        }
        endedOnServer = true;
        // Keep the stored session recoverable until its export intent is durable.
        await rememberIntegrationSessionEnd(currentSessionId);
        if (!isOperationCurrent()) {
          return null;
        }
        // The summary screen reads this cache next; without the write it can
        // show the copy cached at the start of the session (#6903).
        if (queryClient && response.endSession) {
          await seedEndedSessionCaches(queryClient, response.endSession);
        }
        if (!isOperationCurrent()) {
          return null;
        }
        await clearSession({ isOperationCurrent });
        if (credentialGeneration !== getCredentialGeneration() || sessionIdRef.current !== null) {
          return null;
        }
        locallyEndingSessionIdRef.current = null;
        suppressedRemoteEndSessionIdRef.current = null;
        track(SHARED_EVENTS.SessionEnded, {
          sessionId: currentSessionId,
          // Seconds (not minutes) to match web's Session Ended property/unit
          // (session-lifecycle-tracking.ts) so both platforms land on one
          // PostHog dimension.
          durationSec:
            response.endSession?.durationMinutes != null ? Math.round(response.endSession.durationMinutes * 60) : null,
          // Counts only — never the recap text — so PostHog carries whether a
          // recap was written and its length without leaking user copy.
          hasNotes: trimmedNotes.length > 0,
          notesLength: trimmedNotes.length,
        });
        showToast(t('mobile.toast.sessionEnded'), 'success');
        return response.endSession;
      } catch (error) {
        if (!isOperationCurrent()) {
          return null;
        }
        const remoteEndAlreadyApplied = suppressedRemoteEndSessionIdRef.current === currentSessionId;
        locallyEndingSessionIdRef.current = null;
        suppressedRemoteEndSessionIdRef.current = null;
        if (endedOnServer) {
          reportHandledError(error, { tags: { source: 'integration', op: 'capture-local-session-end' } });
          showToast(t('mobile.queue.endSessionSavePending'), 'error');
          return null;
        }
        if (remoteEndAlreadyApplied) {
          try {
            await rememberIntegrationSessionEnd(currentSessionId);
          } catch (captureError) {
            reportHandledError(captureError, { tags: { source: 'integration', op: 'capture-remote-session-end' } });
            showToast(t('mobile.queue.endSessionSavePending'), 'error');
            return null;
          }
        }
        // A failed end still drops us out of the session locally, so tell the
        // server we left rather than leaving peers to discover it after the
        // 60s disconnect grace. This path is reached most often by a
        // participant who isn't the creator (the HTTP endSession branch
        // authorizes on createdByUserId alone), and until #3502 they were
        // silently ejected AND left as a ghost in everyone else's roster.
        // Best-effort with its own timeout; when the remote end already
        // applied, LEAVE_SESSION is a no-op server-side (no ctx.sessionId).
        await clearSession({ notifyServer: true, isOperationCurrent });
        if (credentialGeneration !== getCredentialGeneration() || sessionIdRef.current !== null) {
          return null;
        }
        if (remoteEndAlreadyApplied) {
          showToast(t('mobile.toast.sessionEnded'), 'success');
        } else {
          // Production masks GraphQL errors to "Unexpected error", so we
          // genuinely cannot tell an authorization refusal from a dropped
          // network here. This message is true either way — and unlike the
          // old generic `actionFailed` it tells the climber what actually
          // happened to their session membership.
          showToast(t('mobile.queue.endSessionFailedLeft'), 'error');
        }
        return null;
      }
    },
    [clearSession, queryClient, showToast, t],
  );

  const joinSession = useCallback(
    async (sessionToJoin: string, opts: JoinSessionOptions): Promise<boolean> => {
      const pathBoard = parseBoardPath(opts.boardPath);
      const previousSessionId = sessionIdRef.current;
      let locallyPublished = false;
      const isOperationCurrent = () =>
        sessionIdRef.current === (locallyPublished ? sessionToJoin : previousSessionId) &&
        opts.isOperationCurrent?.() !== false &&
        boardVisibilityRef.current(opts.userBoard) &&
        (!pathBoard || boardVisibilityRef.current(pathBoard));
      if (!isOperationCurrent()) {
        return false;
      }
      // Idempotent against double-tap / re-entrant deep links.
      if (sessionIdRef.current === sessionToJoin) {
        return true;
      }
      const commit = async () => {
        const activeBoardSet = await setActiveBoard(opts.userBoard, isOperationCurrent);
        if (!activeBoardSet || !isOperationCurrent()) {
          return false;
        }
        onSessionContextChanging();
        if (opts.expectedBoardPath && previousSessionId) {
          seedFailedSessionIdRef.current = null;
          dispatch({ type: 'INITIAL_QUEUE_DATA', payload: { queue: [], currentClimbQueueItem: null } });
          setPlaylistSuggestionSourceState(null);
          void clearActivePartnerWorkout(previousSessionId).catch((error: unknown) => {
            reportHandledError(error, { tags: { source: 'partner-workout', op: 'switch-session' } });
          });
        }
        locallyPublished = true;
        sessionIdRef.current = sessionToJoin;
        setSessionId(sessionToJoin);
        const persistJoin = async () => {
          await Promise.all([
            setStoredSessionId(sessionToJoin),
            opts.expectedBoardPath && previousSessionId ? clearStoredCreatedSessionId() : undefined,
          ]);
          if (!isOperationCurrent()) {
            return;
          }
          // A FullSync now owns the queue. Discard the stale solo snapshot.
          await clearStoredQueueSnapshot();
        };
        try {
          await persistJoin();
        } catch (error) {
          if (!opts.expectedBoardPath) {
            throw error;
          }
          // The accepted room is already live. Surface a failed cold-start
          // preference write without making the accepted switch look refused.
          reportHandledError(error, { tags: { source: 'queue-sync', op: 'persist-confirmed-join' } });
        }
        return isOperationCurrent();
      };
      if (!opts.expectedBoardPath) {
        return commit();
      }
      if (!joinConfirmedSession) {
        return false;
      }
      return joinConfirmedSession(
        {
          sessionId: sessionToJoin,
          boardPath: opts.boardPath,
          expectedBoardPath: opts.expectedBoardPath,
          isOperationCurrent,
        },
        commit,
      );
    },
    [
      dispatch,
      joinConfirmedSession,
      onSessionContextChanging,
      seedFailedSessionIdRef,
      sessionIdRef,
      setActiveBoard,
      setPlaylistSuggestionSourceState,
      setSessionId,
    ],
  );

  return { createSessionWithConfig, joinSession, endSession, clearSession };
}
