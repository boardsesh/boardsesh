import { useEffect, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  SAVE_TICK,
  type SaveTickMutationVariables,
  type SaveTickMutationResponse,
} from '@boardsesh/graphql/operations';
import type { BoardName } from '@boardsesh/shared-schema';
import { invalidateTickPlaylists } from './invalidate-tick-playlists';
import { useBoardAdapter } from './adapter';
import {
  accumulatedLogbookQueryKey,
  fetchLogbookQueryKeyPrefix,
  fetchedLogbookClimbUuidsQueryKey,
  toLogbookEntry,
  type LogbookEntry,
} from './logbook-keys';
import {
  applySavedTickToLogbook,
  buildOptimisticTickEntry,
  rollbackOptimisticTick,
  type SaveTickOptions,
} from './tick-helpers';
import {
  acknowledgeOptimisticAscent,
  beginOptimisticAscent,
  markOptimisticAscentQueued,
  rejectOptimisticAscent,
  setClimbStatsAuthEpoch,
  type ClimbStatsKey,
} from './climb-stats-store';
import { createAcknowledgedClimbStatsReadOwner } from './use-effective-climb-stats';

/**
 * Build a collision-resistant temp uuid for the optimistic entry. Falls back
 * to a counter-based suffix when `crypto.randomUUID` isn't available
 * (older RN Hermes builds). `Date.now()` alone is not enough — two rapid
 * taps within the same millisecond would collide and clobber each other's
 * onSuccess/onError contexts.
 */
let tempUuidCounter = 0;
function nextTempUuid(): string {
  const cryptoObj: { randomUUID?: () => string } | undefined =
    typeof globalThis === 'undefined' ? undefined : (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return `temp-${cryptoObj.randomUUID()}`;
  }
  tempUuidCounter = (tempUuidCounter + 1) % Number.MAX_SAFE_INTEGER;
  return `temp-${Date.now()}-${tempUuidCounter}`;
}

// The save response carries the historical tick, not a fresh opinion. The
// form may have read a standalone vote on a climb with no previous tick.
// Preserve its clocks on both the temporary entry and its replacement.
function optimisticOpinion(boardName: BoardName | null, options: SaveTickOptions): LogbookEntry['currentOpinion'] {
  const { priorOpinion, climbUuid, angle, qualityEdited, difficultyEdited, opinionAt } = options;
  if (!boardName || !opinionAt) {
    return undefined;
  }
  const prior =
    priorOpinion?.boardType === boardName && priorOpinion.climbUuid === climbUuid && priorOpinion.angle === angle
      ? priorOpinion
      : null;
  return {
    boardType: boardName,
    climbUuid,
    angle,
    partial: prior ? prior.partial : true,
    quality: qualityEdited ? (options.quality ?? null) : (prior?.quality ?? null),
    difficulty: difficultyEdited ? (options.difficulty ?? null) : (prior?.difficulty ?? null),
    ratingUpdatedAt: qualityEdited ? opinionAt : (prior?.ratingUpdatedAt ?? null),
    difficultyUpdatedAt: difficultyEdited ? opinionAt : (prior?.difficultyUpdatedAt ?? null),
  };
}

/**
 * Save a tick (logbook entry) via GraphQL mutation. Provides optimistic
 * updates against the accumulated logbook cache: inserts a temp entry on
 * mutate, replaces it with the server response on success, rolls back on
 * error. Stats / climb caches are invalidated post-success so dependent
 * surfaces refresh without a manual reload.
 */
export function useSaveTick(boardName: BoardName | null) {
  const adapter = useBoardAdapter();
  const { isAuthenticated, executeHttp, onTickSaved, saveTickOffline } = adapter;
  const queryClient = useQueryClient();
  const accumulatedKey = accumulatedLogbookQueryKey(boardName);
  const acknowledgedReadOwnerRef = useRef<ReturnType<typeof createAcknowledgedClimbStatsReadOwner> | null>(null);
  if (!acknowledgedReadOwnerRef.current) {
    acknowledgedReadOwnerRef.current = createAcknowledgedClimbStatsReadOwner();
  }
  const acknowledgedReadOwner = acknowledgedReadOwnerRef.current;
  const readLifecycleGenerationRef = useRef(0);
  const currentAuthEpoch = adapter.captureAuthEpoch?.() ?? 0;

  useEffect(() => {
    const activeGeneration = readLifecycleGenerationRef.current + 1;
    readLifecycleGenerationRef.current = activeGeneration;
    return () => {
      acknowledgedReadOwner.cancelAll();
      // Fence mutation completions from the lifecycle being torn down. The
      // next setup advances the generation again, so StrictMode replay and a
      // board/auth transition cannot make an old completion current merely by
      // setting a shared mounted flag back to true.
      if (readLifecycleGenerationRef.current === activeGeneration) {
        readLifecycleGenerationRef.current = activeGeneration + 1;
      }
    };
  }, [acknowledgedReadOwner, adapter, boardName, currentAuthEpoch]);

  return useMutation({
    mutationFn: async (options: SaveTickOptions) => {
      if (!isAuthenticated) {
        throw new Error('Not authenticated');
      }
      if (!boardName) {
        throw new Error('No board selected');
      }

      const variables: SaveTickMutationVariables = {
        input: {
          ...(options.uuid ? { uuid: options.uuid } : {}),
          boardType: boardName,
          climbUuid: options.climbUuid,
          angle: options.angle,
          isMirror: options.isMirror,
          status: options.status,
          attemptCount: options.attemptCount,
          quality: options.quality,
          difficulty: options.difficulty,
          qualityEdited: options.qualityEdited,
          difficultyEdited: options.difficultyEdited,
          opinionAt: options.opinionAt,
          isBenchmark: options.isBenchmark,
          comment: options.comment,
          climbedAt: options.climbedAt,
          reportingTime: options.reportingTime,
          sessionId: options.sessionId,
          layoutId: options.layoutId,
          sizeId: options.sizeId,
          setIds: options.setIds,
          boardUuid: options.boardUuid,
          ...(options.boardId != null ? { boardId: options.boardId } : {}),
          videoUrl: options.videoUrl,
          privacy: options.privacy,
        },
      };

      const offlineSavedTick = await saveTickOffline?.(variables, { queryClient, executeHttp });
      if (offlineSavedTick) {
        return { savedTick: offlineSavedTick, delivery: 'queued' as const };
      }

      const response = await executeHttp<SaveTickMutationResponse, SaveTickMutationVariables>(SAVE_TICK, variables);
      return { savedTick: response.saveTick, delivery: 'acknowledged' as const };
    },
    onMutate: async (options) => {
      // Capture before the first await. A board/auth transition can commit
      // while cancelQueries is pending; that mutation must remain tied to the
      // lifecycle in which the user initiated it.
      const readLifecycleGeneration = readLifecycleGenerationRef.current;
      // Cancel outgoing fetch batches so stale responses merge against the
      // latest accumulated cache entry instead of racing the optimistic write.
      await queryClient.cancelQueries({ queryKey: fetchLogbookQueryKeyPrefix(boardName) });

      const tempUuid = nextTempUuid();
      const authEpoch = adapter.captureAuthEpoch?.() ?? 0;
      setClimbStatsAuthEpoch(authEpoch);
      const statsKey: ClimbStatsKey | null =
        boardName && options.layoutId != null && options.layoutId > 0
          ? {
              boardType: boardName,
              layoutId: options.layoutId,
              climbUuid: options.climbUuid,
              angle: options.angle,
            }
          : null;
      const existingLogbook = queryClient.getQueryData<LogbookEntry[]>(accumulatedKey) ?? [];
      const fetchedClimbUuids = queryClient.getQueryData<ReadonlySet<string>>(
        fetchedLogbookClimbUuidsQueryKey(boardName),
      );
      const isAscent = options.status === 'flash' || options.status === 'send';
      const hasKnownPriorAscent = existingLogbook.some(
        (entry) =>
          !entry.uuid.startsWith('temp-') &&
          entry.climb_uuid === options.climbUuid &&
          entry.angle === options.angle &&
          entry.is_ascent,
      );
      const baseAscensionistCount =
        options.baseAscensionistCount != null && Number.isFinite(options.baseAscensionistCount)
          ? options.baseAscensionistCount
          : null;
      const resolveOnMutate = () => {
        if (
          adapter.supportsClimbStatsOptimism === true &&
          statsKey &&
          isAscent &&
          baseAscensionistCount != null &&
          fetchedClimbUuids?.has(options.climbUuid) &&
          !hasKnownPriorAscent
        ) {
          return `${authEpoch}:${tempUuid}`;
        }
        return null;
      };
      const statsToken = resolveOnMutate();
      if (statsKey && statsToken && baseAscensionistCount != null) {
        beginOptimisticAscent(statsKey, statsToken, authEpoch, baseAscensionistCount);
      }
      const optimisticEntry = buildOptimisticTickEntry(options, tempUuid);
      optimisticEntry.currentOpinion = optimisticOpinion(boardName, options);
      queryClient.setQueryData<LogbookEntry[]>(accumulatedKey, (existing = []) => [optimisticEntry, ...existing]);

      return { tempUuid, authEpoch, statsKey, statsToken, readLifecycleGeneration };
    },
    onSuccess: ({ savedTick, delivery }, options, context) => {
      // The SaveTick document does not select `climbRevision` (it is also the
      // outbox document), so the saved row's version is not known and the
      // send counts until a later read fills it in (`isTickOnCurrentHolds`).
      const savedEntry = toLogbookEntry(savedTick);
      if (savedEntry.currentOpinion === undefined) {
        savedEntry.currentOpinion = optimisticOpinion(boardName, options);
      }
      // `setQueriesData` (not `setQueryData`) so a logbook cache that was
      // removed mid-flight (e.g. invalidate fired between mutate and
      // success) is NOT recreated. setQueriesData iterates already-existing
      // queries; a removed entry just doesn't get the update.
      queryClient.setQueriesData<LogbookEntry[]>({ queryKey: accumulatedKey, exact: true }, (existing = []) =>
        applySavedTickToLogbook(existing ?? [], savedEntry, context?.tempUuid),
      );

      if (context?.statsToken && context.statsKey && (adapter.isAuthEpochCurrent?.(context.authEpoch) ?? true)) {
        if (delivery === 'queued') {
          const eagerlySettled = markOptimisticAscentQueued(context.statsToken, savedTick.uuid, context.authEpoch);
          if (
            eagerlySettled?.status === 'acknowledged' &&
            context.readLifecycleGeneration === readLifecycleGenerationRef.current
          ) {
            acknowledgedReadOwner.schedule(adapter, eagerlySettled.key, eagerlySettled.token);
          }
        } else {
          acknowledgeOptimisticAscent(context.statsToken, context.authEpoch);
          if (context.readLifecycleGeneration === readLifecycleGenerationRef.current) {
            acknowledgedReadOwner.schedule(adapter, context.statsKey, context.statsToken);
          }
        }
      }

      // Queued saves refresh server-backed lists when the outbox confirms the write.
      if (delivery !== 'queued') {
        invalidateTickPlaylists(queryClient);
        void queryClient.invalidateQueries({ queryKey: ['localTicks', options.climbUuid] });
        void queryClient.invalidateQueries({ queryKey: ['logbook', boardName, 'fetch'] });
        // Everyone's logs on the climb: a new log is one more climber on it.
        void queryClient.invalidateQueries({ queryKey: ['climbLogs'] });
      }
      onTickSaved?.(options.climbUuid, options.angle);

      // Bust the stats caches so the next visit reflects the new tick.
      // React Query does prefix matching on queryKey arrays — the bare root
      // string invalidates every variant (e.g. ['userTicks', '<any-userId>']).
      void queryClient.invalidateQueries({ queryKey: ['userTicks'] });
      void queryClient.invalidateQueries({ queryKey: ['userProfileStats'] });
      void queryClient.invalidateQueries({ queryKey: ['userClimbPercentile'] });

      // Climb detail / search surfaces show a "ticked" state derived from
      // these queries — keep them refreshing after a tick. The mobile climb
      // library reads ['infiniteSearchClimbs'] plus ['searchClimbsCount'];
      // ['searchClimbs'] is the paged web/other-surface variant. A tick at an
      // angle the climb had no stats row for changes the grade those rows show,
      // so all three have to refetch (issue #4798). Personal grades (#4828)
      // make that load-bearing rather than cosmetic: a tick carrying the
      // climber's own grade changes which band the climb belongs in, so a stale
      // list keeps showing a re-graded climb in the band it just left.
      void queryClient.invalidateQueries({ queryKey: ['climb'] });
      void queryClient.invalidateQueries({ queryKey: ['searchClimbs'] });
      void queryClient.invalidateQueries({ queryKey: ['infiniteSearchClimbs'] });
      void queryClient.invalidateQueries({ queryKey: ['searchClimbsCount'] });

      // The You-page Logbook tab feed and the Sessions feed/detail are separate
      // cache families from the optimistically-updated accumulated logbook, so
      // a new tick won't appear there without busting them. Matches the
      // edit/delete path (use-mutate-tick) — the create path was missing these.
      void queryClient.invalidateQueries({ queryKey: ['userAscentsFeed'] });
      void queryClient.invalidateQueries({ queryKey: ['userGroupedAscentsFeed'] });
      void queryClient.invalidateQueries({ queryKey: ['sessionGroupedFeed'] });
      void queryClient.invalidateQueries({ queryKey: ['sessionDetail'] });

      if (options.videoUrl) {
        void queryClient.invalidateQueries({
          queryKey: ['betaLinks', boardName, options.climbUuid],
        });
      }
    },
    onError: (_err, _options, context) => {
      // Rollback optimistic update. Caller-side toasts (QuickTickBar /
      // LogAscentSheet / web's create-form) handle user-facing error UI to
      // avoid duplicate snackbars.
      if (context?.tempUuid) {
        const { tempUuid } = context;
        // Same setQueriesData reason as onSuccess: don't recreate a removed
        // cache entry on rollback.
        queryClient.setQueriesData<LogbookEntry[]>({ queryKey: accumulatedKey, exact: true }, (existing = []) =>
          rollbackOptimisticTick(existing ?? [], tempUuid),
        );
      }
      if (context?.statsToken && (adapter.isAuthEpochCurrent?.(context.authEpoch) ?? true)) {
        rejectOptimisticAscent(context.statsToken, context.authEpoch);
      }
    },
  });
}
