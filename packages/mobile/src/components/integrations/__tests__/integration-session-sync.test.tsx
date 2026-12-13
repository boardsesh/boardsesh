// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { IntegrationFinalizationIntent } from '../../../lib/integrations/session-finalizer';

const mocks = vi.hoisted(() => ({
  token: 'token' as string | null,
  stored: [] as IntegrationFinalizationIntent[],
  request: vi.fn(),
  reportHandledError: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));
vi.mock('../../../lib/auth-store', () => ({
  getAuthToken: async () => mocks.token,
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
  subscribeAuthCredentialGenerationChanges: () => () => undefined,
}));
vi.mock('../../../lib/privacy/privacy-cache', () => ({ getCredentialGeneration: () => 1 }));
vi.mock('../../../lib/jwt-user-id', () => ({ userIdFromJwt: () => 'user-1' }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => false }));
vi.mock('../../../lib/workout-run-store', () => ({
  getWorkoutRunState: () => null,
  hydrateWorkoutRun: async () => 'clean',
}));
vi.mock('../../../lib/ended-workout-store', () => ({
  getEndedWorkout: () => undefined,
  hydrateEndedWorkouts: async () => undefined,
}));
vi.mock('../../../offline/session-workout-outbox', () => ({ enqueueEndedSessionWorkout: vi.fn() }));
vi.mock('../../../offline/mutation-delivery-store', () => ({ subscribeMutationDelivery: () => () => undefined }));
vi.mock('../../../offline/outbox-store', () => ({ useOutboxSummary: () => null }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../lib/connectivity/connectivity-store', () => ({
  subscribeConnectivity: () => () => undefined,
  getConnectivitySnapshot: () => ({ effectiveOffline: false }),
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: mocks.reportHandledError }));
vi.mock('../../../lib/integrations/session-export-readiness', () => {
  class SessionExportNotReadyError extends Error {}
  return {
    SessionExportNotReadyError,
    // Keep every captured intent on the device so the test can read it back.
    assertSessionExportReady: async () => {
      throw new SessionExportNotReadyError();
    },
    getSessionExportOwnedDatabase: async () => ({}),
    readSessionExportPendingWrites: async () => ({ finalizing: false, ticks: 0, workouts: 0 }),
  };
});
vi.mock('../../../lib/integrations/session-finalization-store', () => ({
  readIntegrationFinalizationIntents: async () => structuredClone(mocks.stored),
  writeIntegrationFinalizationIntents: async (_userId: string, intents: IntegrationFinalizationIntent[]) => {
    mocks.stored = structuredClone(intents);
  },
}));

import { IntegrationSessionSync } from '../IntegrationSessionSync';
import { integrationStatusesQueryKey } from '../../../lib/graphql/hooks/use-integrations';
import { rememberIntegrationSessionEnd } from '../../../lib/integrations/session-finalization-events';

function stravaStatus(connected: boolean) {
  return {
    integrations: [
      { provider: 'STRAVA', available: true, unavailableReason: null, connected, autoSyncEnabled: connected },
    ],
  };
}

let queryClient: QueryClient;
let unmount: (() => void) | undefined;

function mount() {
  const view = render(
    createElement(QueryClientProvider, { client: queryClient }, createElement(IntegrationSessionSync)),
  );
  unmount = view.unmount;
}

beforeEach(() => {
  queryClient = new QueryClient();
  mocks.token = 'token';
  mocks.stored = [];
  mocks.request.mockReset().mockResolvedValue({});
  mocks.reportHandledError.mockReset();
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
  queryClient.clear();
});

describe('IntegrationSessionSync session-end capture', () => {
  it('lets a climber known to have no Strava connection end the session, even when setup fails', async () => {
    queryClient.setQueryData(integrationStatusesQueryKey(1), stravaStatus(false));
    mocks.token = null; // Without the gate this handler would throw "Integration account unavailable".
    mount();
    await expect(rememberIntegrationSessionEnd('session-1')).resolves.toBeUndefined();
    expect(mocks.stored).toEqual([]);
  });

  it('captures the end for a connected climber', async () => {
    queryClient.setQueryData(integrationStatusesQueryKey(1), stravaStatus(true));
    mount();
    await rememberIntegrationSessionEnd('session-1');
    await waitFor(() => expect(mocks.stored.map((intent) => intent.sessionId)).toEqual(['session-1']));
  });

  it('still captures when no status is cached yet, so a connected climber never loses an upload', async () => {
    mount();
    await rememberIntegrationSessionEnd('session-1');
    await waitFor(() => expect(mocks.stored.map((intent) => intent.sessionId)).toEqual(['session-1']));
  });

  it('still fails loudly on a cold start where the account cannot be read', async () => {
    mocks.token = null;
    mount();
    await expect(rememberIntegrationSessionEnd('session-1')).rejects.toThrow('Integration account unavailable');
  });
});
