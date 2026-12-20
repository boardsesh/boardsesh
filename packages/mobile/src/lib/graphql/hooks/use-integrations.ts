import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import {
  GET_INTEGRATIONS,
  DISCONNECT_INTEGRATION,
  SET_INTEGRATION_AUTO_SYNC,
  SYNC_SESSION_TO_INTEGRATION,
  GET_SESSION_INTEGRATION_EXPORT,
  GET_INTEGRATION_SESSION_PREVIEW,
  GET_STRAVA_SLOTS,
  type GetIntegrationsResponse,
  type GetStravaSlotsResponse,
  type DisconnectIntegrationVariables,
  type DisconnectIntegrationResponse,
  type SetIntegrationAutoSyncVariables,
  type SetIntegrationAutoSyncResponse,
  type SyncSessionToIntegrationVariables,
  type SyncSessionToIntegrationResponse,
  type GetSessionIntegrationExportResponse,
  type GetIntegrationSessionPreviewResponse,
  type GetIntegrationSessionPreviewVariables,
} from '@boardsesh/graphql/operations/integrations';
import type { IntegrationProvider, SessionCardFormat } from '@boardsesh/shared-schema';
import { useAuth } from '../../../providers/auth-provider';
import { track } from '../../analytics';
import {
  captureAuthCredentialGeneration,
  isAuthCredentialGenerationCurrent,
  subscribeAuthCredentialGenerationChanges,
} from '../../auth-store';
import { assertSessionExportReady, readSessionExportPendingWrites } from '../../integrations/session-export-readiness';
import { subscribeMutationDelivery } from '../../../offline/mutation-delivery-store';
import { useOutboxSummary } from '../../../offline/outbox-store';
import { getDatabaseHandle } from '../../../db';
import { useIsOffline } from '../../../hooks/use-is-offline';
import {
  rememberIntegrationSessionEnd,
  subscribeIntegrationFinalizationChanges,
} from '../../integrations/session-finalization-events';
import { getHttpClient } from '../client';

const INTEGRATION_STATUSES_KEY = ['integrationStatuses'] as const;
const SESSION_EXPORT_KEY = ['sessionIntegrationExport'] as const;
const INTEGRATION_EXPORT_POLL_LIMIT_MS = 30_000;

function requireCurrentAccount(generation: number): void {
  if (!isAuthCredentialGenerationCurrent(generation)) {
    throw new Error('Integration account changed');
  }
}

/** A login generation owns every private query and in-flight mutation result. */
function useIntegrationAccount() {
  const { isAuthenticated } = useAuth();
  const generation = useSyncExternalStore(
    subscribeAuthCredentialGenerationChanges,
    captureAuthCredentialGeneration,
    captureAuthCredentialGeneration,
  );
  return { isAuthenticated, generation };
}

export function integrationExportQueryKey(generation: number, provider: IntegrationProvider, sessionId: string) {
  return [...SESSION_EXPORT_KEY, generation, provider, sessionId] as const;
}

async function purgeIntegrationCachedData(queryClient: QueryClient, generation: number, provider: IntegrationProvider) {
  const exportKey = [...SESSION_EXPORT_KEY, generation, provider];
  const previewKey = ['integrationSessionPreview', generation];
  await Promise.all([
    queryClient.cancelQueries({ queryKey: exportKey }),
    queryClient.cancelQueries({ queryKey: previewKey }),
  ]);
  if (!isAuthCredentialGenerationCurrent(generation)) {
    return;
  }
  queryClient.setQueriesData<GetSessionIntegrationExportResponse>(
    { queryKey: exportKey },
    (response) =>
      response && {
        sessionIntegrationExport: response.sessionIntegrationExport
          ? {
              ...response.sessionIntegrationExport,
              externalActivityId: null,
              externalActivityUrl: null,
              error: null,
            }
          : null,
      },
  );
  queryClient.removeQueries({ queryKey: previewKey });
}

export function integrationStatusesQueryKey(generation: number) {
  return [...INTEGRATION_STATUSES_KEY, generation] as const;
}

/**
 * Whether the cached status list for this login says Strava is connected.
 * `undefined` when nothing is cached yet (cold start, offline): the caller
 * must not read that as "not connected".
 */
export function readCachedStravaConnected(queryClient: QueryClient, generation: number): boolean | undefined {
  const cached = queryClient.getQueryData<GetIntegrationsResponse>(integrationStatusesQueryKey(generation));
  if (!cached) {
    return undefined;
  }
  return cached.integrations.some((status) => status.provider === 'STRAVA' && status.connected);
}

export function useIntegrationStatuses() {
  const queryClient = useQueryClient();
  const { isAuthenticated, generation } = useIntegrationAccount();
  return useQuery({
    queryKey: integrationStatusesQueryKey(generation),
    queryFn: async () => {
      requireCurrentAccount(generation);
      const response = await getHttpClient().request<GetIntegrationsResponse>(GET_INTEGRATIONS);
      requireCurrentAccount(generation);
      for (const status of response.integrations) {
        if (status.status === 'revoked') {
          await purgeIntegrationCachedData(queryClient, generation, status.provider);
        }
      }
      return response;
    },
    select: (response) => response.integrations,
    enabled: isAuthenticated,
    staleTime: 30_000,
    retry: false,
  });
}

/**
 * Strava's open athlete slots. Only the session summary's offer asks, and only
 * while it is about to show (`enabled`), so no other screen pays for the count.
 */
export function useStravaSlots(enabled: boolean) {
  const { isAuthenticated, generation } = useIntegrationAccount();
  return useQuery({
    queryKey: ['stravaSlots', generation],
    queryFn: async () => {
      requireCurrentAccount(generation);
      const response = await getHttpClient().request<GetStravaSlotsResponse>(GET_STRAVA_SLOTS);
      requireCurrentAccount(generation);
      return response;
    },
    select: (response) => response.integrations.find((status) => status.provider === 'STRAVA') ?? null,
    enabled: enabled && isAuthenticated,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export function useDisconnectIntegration() {
  const queryClient = useQueryClient();
  const { generation } = useIntegrationAccount();
  return useMutation({
    mutationFn: async (variables: DisconnectIntegrationVariables) => {
      requireCurrentAccount(generation);
      const response = await getHttpClient().request<DisconnectIntegrationResponse>(DISCONNECT_INTEGRATION, variables);
      requireCurrentAccount(generation);
      return response;
    },
    onSuccess: async (_response, variables) => {
      if (!isAuthCredentialGenerationCurrent(generation)) {
        return;
      }
      await purgeIntegrationCachedData(queryClient, generation, variables.provider);
      if (!isAuthCredentialGenerationCurrent(generation)) {
        return;
      }
      queryClient.setQueryData<GetIntegrationsResponse>(
        [...INTEGRATION_STATUSES_KEY, generation],
        (response) =>
          response && {
            integrations: response.integrations.map((status) =>
              status.provider === variables.provider
                ? {
                    provider: status.provider,
                    available: status.available,
                    unavailableReason: status.unavailableReason,
                    connected: false,
                    autoSyncEnabled: false,
                  }
                : status,
            ),
          },
      );
      void queryClient.invalidateQueries({ queryKey: [...INTEGRATION_STATUSES_KEY, generation] });
      void queryClient.invalidateQueries({ queryKey: [...SESSION_EXPORT_KEY, generation] });
      track(SHARED_EVENTS.IntegrationDisconnected, { integration: variables.provider.toLowerCase() });
    },
  });
}

export function useSetIntegrationAutoSync() {
  const queryClient = useQueryClient();
  const { generation } = useIntegrationAccount();
  const queryKey = [...INTEGRATION_STATUSES_KEY, generation];
  return useMutation({
    // Serialize toggles so an older server response cannot undo the last choice.
    scope: { id: `integrationAutoSync:${generation}` },
    mutationFn: async (variables: SetIntegrationAutoSyncVariables) => {
      requireCurrentAccount(generation);
      const response = await getHttpClient().request<SetIntegrationAutoSyncResponse>(
        SET_INTEGRATION_AUTO_SYNC,
        variables,
      );
      requireCurrentAccount(generation);
      return response;
    },
    onMutate: async (variables) => {
      requireCurrentAccount(generation);
      await queryClient.cancelQueries({ queryKey });
      requireCurrentAccount(generation);
      const previous = queryClient.getQueryData<GetIntegrationsResponse>(queryKey);
      queryClient.setQueryData<GetIntegrationsResponse>(
        queryKey,
        (current) =>
          current && {
            integrations: current.integrations.map((status) =>
              status.provider === variables.provider ? { ...status, autoSyncEnabled: variables.enabled } : status,
            ),
          },
      );
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous && isAuthCredentialGenerationCurrent(generation)) {
        queryClient.setQueryData(queryKey, context.previous);
      }
    },
    onSettled: () => {
      if (isAuthCredentialGenerationCurrent(generation)) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
    onSuccess: (_response, variables) => {
      if (!isAuthCredentialGenerationCurrent(generation)) {
        return;
      }
      track(SHARED_EVENTS.IntegrationAutoSyncToggled, {
        integration: variables.provider.toLowerCase(),
        enabled: variables.enabled,
      });
    },
  });
}

/** Durable server state survives navigation, auto-upload and an app restart. */
export function useSessionIntegrationExport(sessionId: string, enabled = true, finalizing = false) {
  const { generation, isAuthenticated } = useIntegrationAccount();
  const scope = `${generation}:${sessionId}`;
  const pollWindow = useRef<{ scope: string; startedAt: number } | null>(null);
  return useQuery({
    queryKey: integrationExportQueryKey(generation, 'STRAVA', sessionId),
    queryFn: async ({ signal }) => {
      requireCurrentAccount(generation);
      const response = await getHttpClient().request<GetSessionIntegrationExportResponse>({
        document: GET_SESSION_INTEGRATION_EXPORT,
        variables: { provider: 'STRAVA', sessionId },
        signal,
      });
      requireCurrentAccount(generation);
      return response;
    },
    select: (response) => response.sessionIntegrationExport,
    enabled: isAuthenticated && enabled && Boolean(sessionId),
    staleTime: 0,
    retry: false,
    refetchIntervalInBackground: false,
    refetchInterval: (query) => {
      const state = query.state.data?.sessionIntegrationExport?.state;
      if (state !== 'QUEUED' && state !== 'UPLOADING' && !(finalizing && !state)) {
        pollWindow.current = null;
        return false;
      }
      if (pollWindow.current?.scope !== scope) {
        pollWindow.current = { scope, startedAt: Date.now() };
      }
      const elapsed = Date.now() - pollWindow.current.startedAt;
      const interval = elapsed < 5_000 ? 1_000 : 3_000;
      return elapsed + interval <= INTEGRATION_EXPORT_POLL_LIMIT_MS ? interval : false;
    },
  });
}

export function useSyncSessionToIntegration() {
  const queryClient = useQueryClient();
  const { generation } = useIntegrationAccount();
  return useMutation({
    mutationFn: async (variables: SyncSessionToIntegrationVariables) => {
      requireCurrentAccount(generation);
      await assertSessionExportReady(variables.sessionId);
      requireCurrentAccount(generation);
      const response = await getHttpClient().request<SyncSessionToIntegrationResponse>(
        SYNC_SESSION_TO_INTEGRATION,
        variables,
      );
      requireCurrentAccount(generation);
      return response;
    },
    onSuccess: (response, variables) => {
      if (!isAuthCredentialGenerationCurrent(generation)) {
        return;
      }
      queryClient.setQueryData<GetSessionIntegrationExportResponse>(
        integrationExportQueryKey(generation, variables.provider, variables.sessionId),
        { sessionIntegrationExport: response.syncSessionToIntegration },
      );
      if (
        response.syncSessionToIntegration.state === 'SUCCEEDED' &&
        response.syncSessionToIntegration.externalActivityId
      ) {
        track(SHARED_EVENTS.SessionExportedToIntegration, {
          integration: variables.provider.toLowerCase(),
          trigger: 'manual',
        });
      }
    },
  });
}

/** Card bytes are private, transient UI state, never a persisted public URL. */
export function useIntegrationSessionPreview(sessionId: string, format: SessionCardFormat, enabled: boolean) {
  const { generation, isAuthenticated } = useIntegrationAccount();
  return useQuery({
    queryKey: ['integrationSessionPreview', generation, sessionId, format],
    queryFn: async ({ signal }) => {
      requireCurrentAccount(generation);
      await assertSessionExportReady(sessionId);
      requireCurrentAccount(generation);
      const variables: GetIntegrationSessionPreviewVariables = { sessionId, format };
      const response = await getHttpClient().request<GetIntegrationSessionPreviewResponse>({
        document: GET_INTEGRATION_SESSION_PREVIEW,
        variables,
        signal,
      });
      requireCurrentAccount(generation);
      return { ...response.integrationSessionPreview, credentialGeneration: generation };
    },
    enabled: enabled && isAuthenticated,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
}

/** Re-read on delivery instead of polling or trusting summary-screen counters. */
export function useSessionExportReadiness(sessionId: string) {
  const queryClient = useQueryClient();
  const { generation, isAuthenticated } = useIntegrationAccount();
  const offline = useIsOffline();
  const outbox = useOutboxSummary(getDatabaseHandle());
  const queryKey = ['integrationSessionReadiness', generation, sessionId] as const;
  const pending = useQuery({
    queryKey,
    queryFn: () => readSessionExportPendingWrites(sessionId),
    enabled: isAuthenticated,
    networkMode: 'always',
    staleTime: 0,
    retry: false,
  });
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ['integrationSessionReadiness', generation, sessionId] });
  }, [generation, queryClient, sessionId, outbox?.pendingCount, outbox?.deadLetterCount]);
  useEffect(
    () =>
      subscribeMutationDelivery((event) => {
        if (event.tableName === 'boardsesh_ticks' || event.tableName === 'session_workouts') {
          void queryClient.invalidateQueries({ queryKey: ['integrationSessionReadiness', generation, sessionId] });
        }
      }),
    [generation, queryClient, sessionId],
  );
  useEffect(
    () =>
      subscribeIntegrationFinalizationChanges(() => {
        void queryClient.invalidateQueries({ queryKey: ['integrationSessionReadiness', generation, sessionId] });
      }),
    [generation, queryClient, sessionId],
  );
  return {
    finalizing: pending.data?.finalizing === true,
    ready: !offline && pending.isSuccess && pending.data.ticks === 0 && pending.data.workouts === 0,
    offline,
  };
}

/** Recap fallback records the same durable intent as local/remote session end. */
export function useFinalizeIntegrationSession(sessionId: string, enabled: boolean, _offline: boolean) {
  const { generation } = useIntegrationAccount();
  useEffect(() => {
    if (enabled && isAuthCredentialGenerationCurrent(generation)) {
      void rememberIntegrationSessionEnd(sessionId).catch(() => undefined);
    }
  }, [enabled, generation, sessionId]);
}
