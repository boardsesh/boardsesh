import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import {
  FINALIZE_INTEGRATION_SESSION,
  type FinalizeIntegrationSessionResponse,
} from '@boardsesh/graphql/operations/integrations';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlag, useFeatureFlagsResolved } from '../../providers/feature-flags-provider';
import {
  getAuthToken,
  captureAuthCredentialGeneration,
  isAuthCredentialGenerationCurrent,
  subscribeAuthCredentialGenerationChanges,
} from '../../lib/auth-store';
import { userIdFromJwt } from '../../lib/jwt-user-id';
import { getPreference, setPreference } from '../../lib/preference-store';
import { getHttpClient } from '../../lib/graphql/client';
import { integrationExportQueryKey } from '../../lib/graphql/hooks/use-integrations';
import { getWorkoutRunState, hydrateWorkoutRun, readWorkoutRunRecord } from '../../lib/workout-run-store';
import { getEndedWorkout, hydrateEndedWorkouts } from '../../lib/ended-workout-store';
import { enqueueEndedSessionWorkout } from '../../offline/session-workout-outbox';
import { subscribeMutationDelivery } from '../../offline/mutation-delivery-store';
import { getDatabaseHandle } from '../../db';
import { useOutboxSummary } from '../../offline/outbox-store';
import { subscribeConnectivity, getConnectivitySnapshot } from '../../lib/connectivity/connectivity-store';
import { reportHandledError } from '../../lib/error-reporting';
import {
  assertSessionExportReady,
  getSessionExportOwnedDatabase,
  SessionExportNotReadyError,
} from '../../lib/integrations/session-export-readiness';
import { registerIntegrationSessionEndCapture } from '../../lib/integrations/session-finalization-events';
import {
  createIntegrationSessionFinalizer,
  type IntegrationFinalizationIntent,
} from '../../lib/integrations/session-finalizer';

/** App-lifetime owner: neither navigation nor closing the recap cancels delivery. */
export function IntegrationSessionSync() {
  const enabled = useFeatureFlag('strava-integration') === true;
  const flagsResolved = useFeatureFlagsResolved();
  const flagRef = useRef({ enabled, resolved: flagsResolved });
  flagRef.current = { enabled, resolved: flagsResolved };
  const { isAuthenticated, isLoading } = useAuth();
  const generation = useSyncExternalStore(
    subscribeAuthCredentialGenerationChanges,
    captureAuthCredentialGeneration,
    captureAuthCredentialGeneration,
  );
  const queryClient = useQueryClient();
  const [activation, setActivation] = useState(0);
  const outbox = useOutboxSummary(getDatabaseHandle());
  const finalizerRef = useRef<ReturnType<typeof createIntegrationSessionFinalizer> | null>(null);
  useEffect(() => {
    if (flagsResolved)
      void finalizerRef.current?.resolveFlag(enabled).catch((error: unknown) => {
        reportHandledError(error, { tags: { source: 'integration', op: 'resolve-finalization-flag' } });
      });
  }, [enabled, flagsResolved]);
  useEffect(() => {
    finalizerRef.current?.wake(true);
  }, [outbox?.pendingCount, outbox?.deadLetterCount]);

  useEffect(() => {
    if (isLoading) return;
    if (Platform.OS === 'web' || !isAuthenticated) return registerIntegrationSessionEndCapture(async () => {});
    let stopped = false;
    let finalizer: ReturnType<typeof createIntegrationSessionFinalizer> | null = null;
    const current = () => !stopped && isAuthCredentialGenerationCurrent(generation);
    const report = (error: unknown) => {
      if (!(error instanceof SessionExportNotReadyError)) {
        reportHandledError(error, { tags: { source: 'integration', op: 'finalize-session' } });
      }
    };
    const setup = (async () => {
      const token = await getAuthToken();
      const userId = token ? userIdFromJwt(token) : null;
      if (!userId || !current()) return null;
      const key = `boardsesh_integration_finalizations_v1:${userId}`;
      finalizer = createIntegrationSessionFinalizer({
        read: async () => {
          const stored = await getPreference<unknown>(key, { strictParsing: true });
          if (stored === null) return [];
          if (!Array.isArray(stored)) throw new Error('Invalid integration finalization store');
          return stored.map((candidate: unknown): IntegrationFinalizationIntent => {
            if (!candidate || typeof candidate !== 'object') throw new Error('Invalid integration finalization intent');
            const intent = candidate as Partial<IntegrationFinalizationIntent>;
            if (
              typeof intent.sessionId !== 'string' ||
              typeof intent.nextAttemptAt !== 'number' ||
              !Number.isFinite(intent.nextAttemptAt) ||
              typeof intent.workoutPrepared !== 'boolean'
            ) {
              throw new Error('Invalid integration finalization intent');
            }
            const workout = intent.workout === null ? null : readWorkoutRunRecord(intent.workout);
            if (intent.workout !== null && !workout) throw new Error('Invalid integration workout snapshot');
            return {
              sessionId: intent.sessionId,
              nextAttemptAt: intent.nextAttemptAt,
              workoutPrepared: intent.workoutPrepared,
              workout,
              awaitingFlag: intent.awaitingFlag === true,
            };
          });
        },
        write: (intents) => setPreference(key, intents),
        isCurrent: current,
        canDeliver: () => flagRef.current.resolved && flagRef.current.enabled,
        prepareWorkout: async (record) => {
          await getSessionExportOwnedDatabase();
          const outcome = await enqueueEndedSessionWorkout(record, { queryClient, ownerUserId: userId });
          if (outcome === 'failed') throw new SessionExportNotReadyError();
          await getSessionExportOwnedDatabase();
        },
        assertReady: assertSessionExportReady,
        finalize: async (sessionId) => {
          await getHttpClient().request<FinalizeIntegrationSessionResponse>(FINALIZE_INTEGRATION_SESSION, {
            sessionId,
          });
        },
        onAcknowledged: (sessionId) => {
          void queryClient.invalidateQueries({ queryKey: integrationExportQueryKey(generation, 'STRAVA', sessionId) });
        },
        reportError: report,
      });
      finalizerRef.current = finalizer;
      if (flagRef.current.resolved) await finalizer.resolveFlag(flagRef.current.enabled);
      finalizer.wake();
      return { finalizer, userId };
    })();
    void setup.catch(report);

    const unregister = registerIntegrationSessionEndCapture(async (sessionId) => {
      if (flagRef.current.resolved && !flagRef.current.enabled) return;
      // Capture before remote teardown clears the live run. Recovery awaits this
      // handler before removing the stored session, so a cold run is captured too.
      const live = getWorkoutRunState();
      let workout = live?.sessionId === sessionId ? live : null;
      const owner = await setup;
      if (!owner || !current()) throw new Error('Integration account unavailable');
      if (!workout) {
        await hydrateEndedWorkouts(Date.now());
        const ended = getEndedWorkout(sessionId);
        if (ended?.userId === owner.userId) workout = ended;
      }
      if (!workout && !getWorkoutRunState()) {
        if ((await hydrateWorkoutRun(sessionId)) === 'failed') throw new SessionExportNotReadyError();
        const restored = getWorkoutRunState();
        if (restored?.sessionId === sessionId) workout = restored;
      }
      if (!current()) throw new Error('Integration account changed');
      if (flagRef.current.resolved && !flagRef.current.enabled) return;
      await owner.finalizer.remember(sessionId, workout, !flagRef.current.resolved);
      if (!current()) throw new Error('Integration account changed');
    });
    const delivery = subscribeMutationDelivery((event) => {
      if (event.tableName === 'boardsesh_ticks' || event.tableName === 'session_workouts') finalizer?.wake(true);
    });
    let wasOffline = getConnectivitySnapshot().effectiveOffline;
    const connectivity = subscribeConnectivity(() => {
      const offline = getConnectivitySnapshot().effectiveOffline;
      if (wasOffline && !offline) finalizer?.wake(true);
      wasOffline = offline;
    });
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (finalizer) finalizer.wake(true);
        else setActivation((previous) => previous + 1);
      }
    });
    return () => {
      stopped = true;
      unregister();
      finalizer?.stop();
      if (finalizerRef.current === finalizer) finalizerRef.current = null;
      delivery();
      connectivity();
      foreground.remove();
    };
  }, [activation, generation, isAuthenticated, isLoading, queryClient]);
  return null;
}
