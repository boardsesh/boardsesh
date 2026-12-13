// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { GET_INTEGRATIONS, type GetIntegrationsResponse } from '@boardsesh/graphql/operations/integrations';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { IntegrationExportResult } from '@boardsesh/shared-schema';

const mocks = vi.hoisted(() => ({
  generation: 1,
  authenticated: true,
  listeners: new Set<() => void>(),
  request: vi.fn(),
  ready: vi.fn(),
  pendingWrites: vi.fn(),
  track: vi.fn(),
}));
vi.mock('../../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: mocks.authenticated }) }));
vi.mock('../../../auth-store', () => ({
  captureAuthCredentialGeneration: () => mocks.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === mocks.generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  },
}));
vi.mock('../../client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../../analytics', () => ({ track: mocks.track }));
vi.mock('../../../integrations/session-export-readiness', () => ({
  assertSessionExportReady: mocks.ready,
  readSessionExportPendingWrites: mocks.pendingWrites,
}));
vi.mock('../../../../offline/mutation-delivery-store', () => ({ subscribeMutationDelivery: () => () => undefined }));
vi.mock('../../../../offline/outbox-store', () => ({
  useOutboxSummary: () => ({ pendingCount: 0, deadLetterCount: 0 }),
}));
vi.mock('../../../../hooks/use-is-offline', () => ({ useIsOffline: () => false }));
vi.mock('../../../../db', () => ({ getDatabaseHandle: () => ({}) }));

import {
  integrationExportQueryKey,
  useSessionIntegrationExport,
  useSyncSessionToIntegration,
  useDisconnectIntegration,
  useIntegrationStatuses,
  useSetIntegrationAutoSync,
  useSessionExportReadiness,
} from '../use-integrations';
import { notifyIntegrationFinalizationChanges } from '../../../integrations/session-finalization-events';

function result(state: IntegrationExportResult['state']): IntegrationExportResult {
  return {
    provider: 'STRAVA',
    sessionId: 'session-1',
    state,
    externalActivityId: state === 'SUCCEEDED' ? '123' : null,
  };
}
const clients: QueryClient[] = [];
function harness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}
beforeEach(() => {
  mocks.generation = 1;
  mocks.authenticated = true;
  mocks.request.mockReset();
  mocks.ready.mockReset().mockResolvedValue(undefined);
  mocks.pendingWrites.mockReset().mockResolvedValue({ ticks: 0, workouts: 0 });
  mocks.track.mockReset();
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.useRealTimers();
});

describe('private durable Strava upload state', () => {
  it('refreshes mounted readiness when a captured workout changes without an outbox event', async () => {
    const { wrapper } = harness();
    const rendered = renderHook(() => useSessionExportReadiness('session-1'), { wrapper });
    await waitFor(() => expect(rendered.result.current.ready).toBe(true));
    mocks.pendingWrites.mockResolvedValue({ ticks: 0, workouts: 1 });
    act(() => notifyIntegrationFinalizationChanges());
    await waitFor(() => expect(rendered.result.current.ready).toBe(false));
    mocks.pendingWrites.mockResolvedValue({ ticks: 0, workouts: 0 });
    act(() => notifyIntegrationFinalizationChanges());
    await waitFor(() => expect(rendered.result.current.ready).toBe(true));
  });
  it('rehydrates a completed server upload after a fresh query client', async () => {
    mocks.request.mockResolvedValue({ sessionIntegrationExport: result('SUCCEEDED') });
    const { wrapper } = harness();
    const rendered = renderHook(() => useSessionIntegrationExport('session-1'), { wrapper });
    await waitFor(() => expect(rendered.result.current.data?.state).toBe('SUCCEEDED'));
    expect(rendered.result.current.data?.externalActivityId).toBe('123');
  });
  it('keeps a queued mutation in the status cache without success analytics', async () => {
    mocks.request.mockResolvedValue({ syncSessionToIntegration: result('QUEUED') });
    const { client, wrapper } = harness();
    const rendered = renderHook(() => useSyncSessionToIntegration(), { wrapper });
    await act(() => rendered.result.current.mutateAsync({ provider: 'STRAVA', sessionId: 'session-1' }));
    expect(client.getQueryData(integrationExportQueryKey(1, 'STRAVA', 'session-1'))).toEqual({
      sessionIntegrationExport: result('QUEUED'),
    });
    expect(mocks.track).not.toHaveBeenCalled();
  });
  it('rechecks unsaved changes when the athlete taps upload', async () => {
    mocks.ready.mockRejectedValue(new Error('Still saving'));
    const { wrapper } = harness();
    const rendered = renderHook(() => useSyncSessionToIntegration(), { wrapper });
    await act(async () => {
      await expect(rendered.result.current.mutateAsync({ provider: 'STRAVA', sessionId: 'session-1' })).rejects.toThrow(
        'Still saving',
      );
    });
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it('never caches a late old-account mutation under the new login', async () => {
    const gate = Promise.withResolvers<{ syncSessionToIntegration: IntegrationExportResult }>();
    mocks.request.mockReturnValue(gate.promise);
    const { client, wrapper } = harness();
    const rendered = renderHook(() => useSyncSessionToIntegration(), { wrapper });
    const upload = rendered.result.current.mutateAsync({ provider: 'STRAVA', sessionId: 'session-1' });
    const rejected = expect(upload).rejects.toThrow('Integration account changed');
    await waitFor(() => expect(mocks.request).toHaveBeenCalledOnce());
    act(() => {
      mocks.generation = 2;
      mocks.listeners.forEach((listener) => listener());
    });
    gate.resolve({ syncSessionToIntegration: result('SUCCEEDED') });
    await act(async () => {
      await rejected;
    });
    expect(client.getQueryData(integrationExportQueryKey(1, 'STRAVA', 'session-1'))).toBeUndefined();
    expect(client.getQueryData(integrationExportQueryKey(2, 'STRAVA', 'session-1'))).toBeUndefined();
    expect(mocks.track).not.toHaveBeenCalled();
  });
  it('purges Strava identity and links immediately on disconnect while retaining the success marker', async () => {
    mocks.request.mockResolvedValue({ disconnectIntegration: true });
    const { client, wrapper } = harness();
    client.setQueryData(['integrationStatuses', 1], {
      integrations: [
        {
          provider: 'STRAVA',
          connected: true,
          available: true,
          autoSyncEnabled: true,
          externalAccountName: 'Old athlete',
        },
      ],
    });
    client.setQueryData(integrationExportQueryKey(1, 'STRAVA', 'session-1'), {
      sessionIntegrationExport: { ...result('SUCCEEDED'), externalActivityUrl: 'https://strava.com/activities/123' },
    });
    client.setQueryData(['integrationSessionPreview', 1, 'session-1', 'SQUARE'], { imageDataUrl: 'private-card' });
    const rendered = renderHook(() => useDisconnectIntegration(), { wrapper });
    await act(() => rendered.result.current.mutateAsync({ provider: 'STRAVA' }));
    expect(client.getQueryData(['integrationStatuses', 1])).toEqual({
      integrations: [
        { provider: 'STRAVA', connected: false, available: true, unavailableReason: undefined, autoSyncEnabled: false },
      ],
    });
    expect(client.getQueryData(integrationExportQueryKey(1, 'STRAVA', 'session-1'))).toMatchObject({
      sessionIntegrationExport: { state: 'SUCCEEDED', externalActivityId: null, externalActivityUrl: null },
    });
    expect(client.getQueryData(['integrationSessionPreview', 1, 'session-1', 'SQUARE'])).toBeUndefined();
  });
  it('purges mounted activity links and card previews when a status refresh confirms revocation', async () => {
    mocks.request.mockResolvedValue({
      integrations: [
        { provider: 'STRAVA', connected: false, available: true, autoSyncEnabled: false, status: 'revoked' },
      ],
    });
    const { client, wrapper } = harness();
    client.setQueryData(integrationExportQueryKey(1, 'STRAVA', 'session-1'), {
      sessionIntegrationExport: result('SUCCEEDED'),
    });
    client.setQueryData(['integrationSessionPreview', 1, 'session-1', 'SQUARE'], { imageDataUrl: 'private-card' });
    const rendered = renderHook(() => useIntegrationStatuses(), { wrapper });
    await waitFor(() => expect(rendered.result.current.data?.[0].status).toBe('revoked'));
    expect(client.getQueryData(integrationExportQueryKey(1, 'STRAVA', 'session-1'))).toMatchObject({
      sessionIntegrationExport: { state: 'SUCCEEDED', externalActivityId: null },
    });
    expect(client.getQueryData(['integrationSessionPreview', 1, 'session-1', 'SQUARE'])).toBeUndefined();
  });
  it('does not inherit another account’s automatic upload consent', async () => {
    mocks.request.mockResolvedValue({
      integrations: [{ provider: 'STRAVA', connected: true, available: true, autoSyncEnabled: true }],
    });
    const { wrapper } = harness();
    const rendered = renderHook(() => useIntegrationStatuses(), { wrapper });
    await waitFor(() => expect(rendered.result.current.data?.[0].autoSyncEnabled).toBe(true));
    mocks.request.mockResolvedValue({
      integrations: [{ provider: 'STRAVA', connected: false, available: true, autoSyncEnabled: false }],
    });
    act(() => {
      mocks.generation = 2;
      mocks.listeners.forEach((listener) => listener());
    });
    expect(rendered.result.current.data).toBeUndefined();
    await waitFor(() => expect(rendered.result.current.data?.[0].autoSyncEnabled).toBe(false));
  });
  it('follows automatic sharing from no row through upload and stops on success', async () => {
    vi.useFakeTimers();
    mocks.request
      .mockResolvedValueOnce({ sessionIntegrationExport: null })
      .mockResolvedValueOnce({ sessionIntegrationExport: result('QUEUED') })
      .mockResolvedValue({ sessionIntegrationExport: result('SUCCEEDED') });
    const { wrapper } = harness();
    const rendered = renderHook(() => useSessionIntegrationExport('session-1', true, true), { wrapper });
    await act(async () => vi.advanceTimersByTimeAsync(2_100));
    expect(rendered.result.current.data?.state).toBe('SUCCEEDED');
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(mocks.request).toHaveBeenCalledTimes(3);
  });
  it('polls every second for five seconds then every three seconds up to 30 seconds', async () => {
    vi.useFakeTimers();
    mocks.request.mockResolvedValue({ sessionIntegrationExport: result('UPLOADING') });
    const { wrapper } = harness();
    const rendered = renderHook(() => useSessionIntegrationExport('session-1'), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_500);
    });
    expect(mocks.request).toHaveBeenCalledTimes(6);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    const callsAfterBudget = mocks.request.mock.calls.length;
    expect(callsAfterBudget).toBe(14);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180_000);
    });
    expect(mocks.request).toHaveBeenCalledTimes(callsAfterBudget);
    await act(async () => {
      await rendered.result.current.refetch();
    });
    expect(mocks.request).toHaveBeenCalledTimes(callsAfterBudget + 1);
  });
});

const key = ['integrationStatuses', 1];
function statuses(enabled = false): GetIntegrationsResponse {
  return {
    integrations: [
      {
        provider: 'STRAVA',
        connected: true,
        available: true,
        autoSyncEnabled: enabled,
        externalAccountName: 'Owned athlete',
      },
    ],
  };
}
describe('native integration hooks preserve their business behavior', () => {
  it('keeps signed-out status reads idle', async () => {
    mocks.authenticated = false;
    const current = harness();
    const { result } = renderHook(useIntegrationStatuses, current);
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.fetchStatus).toBe('idle');
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('unwraps statuses while retaining an account-scoped query key and the native document', async () => {
    const current = harness();
    mocks.request.mockResolvedValue(statuses());
    const { result } = renderHook(useIntegrationStatuses, current);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(statuses().integrations);
    expect(current.client.getQueryData(key)).toEqual(statuses());
    expect(mocks.request).toHaveBeenCalledWith(GET_INTEGRATIONS);
  });

  it('keeps disconnect refetch nonblocking and tracks the actual provider', async () => {
    const current = harness();
    mocks.request.mockResolvedValue({ disconnectIntegration: true });
    let release!: () => void;
    vi.spyOn(current.client, 'invalidateQueries').mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const { result } = renderHook(useDisconnectIntegration, current);
    await act(async () => {
      await result.current.mutateAsync({ provider: 'STRAVA' });
    });
    expect(mocks.track).toHaveBeenCalledWith(SHARED_EVENTS.IntegrationDisconnected, { integration: 'strava' });
    await act(async () => {
      release();
    });
  });

  it('optimistically flips auto-sync and restores the original snapshot on failure', async () => {
    const current = harness();
    current.client.setQueryData(key, statuses());
    let refuse!: (reason: Error) => void;
    mocks.request.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          refuse = reject;
        }),
    );
    const invalidate = vi.spyOn(current.client, 'invalidateQueries');
    const { result } = renderHook(useSetIntegrationAutoSync, current);
    let pending!: Promise<unknown>;
    act(() => {
      pending = result.current.mutateAsync({ provider: 'STRAVA', enabled: true });
    });
    const refused = expect(pending).rejects.toThrow('Owned upstream refusal');
    await waitFor(() => expect(current.client.getQueryData(key)).toEqual(statuses(true)));
    await act(async () => {
      refuse(new Error('Owned upstream refusal'));
      await refused;
    });
    expect(current.client.getQueryData(key)).toEqual(statuses());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: key });
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('keeps the successful auto-sync update and provider attribution', async () => {
    const current = harness();
    current.client.setQueryData(key, statuses());
    mocks.request.mockResolvedValue({ setIntegrationAutoSync: statuses(true).integrations[0] });
    const { result } = renderHook(useSetIntegrationAutoSync, current);
    await act(async () => {
      await result.current.mutateAsync({ provider: 'STRAVA', enabled: true });
    });
    expect(current.client.getQueryData(key)).toEqual(statuses(true));
    expect(mocks.track).toHaveBeenCalledWith(SHARED_EVENTS.IntegrationAutoSyncToggled, {
      integration: 'strava',
      enabled: true,
    });
  });

  it('does not invent an optimistic status when no snapshot exists', async () => {
    const current = harness();
    mocks.request.mockResolvedValue({ setIntegrationAutoSync: statuses(true).integrations[0] });
    const { result } = renderHook(useSetIntegrationAutoSync, current);
    await act(async () => {
      await result.current.mutateAsync({ provider: 'STRAVA', enabled: true });
    });
    expect(current.client.getQueryData(key)).toBeUndefined();
  });

  it('keeps domain export errors available to the caller without success analytics', async () => {
    const current = harness();
    const response = {
      syncSessionToIntegration: {
        provider: 'STRAVA',
        sessionId: 'owned-session',
        state: 'FAILED',
        error: 'not_connected',
      },
    };
    mocks.request.mockResolvedValue(response);
    const { result } = renderHook(useSyncSessionToIntegration, current);
    await act(async () => {
      expect(await result.current.mutateAsync({ provider: 'STRAVA', sessionId: 'owned-session' })).toEqual(response);
    });
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('tracks a successful manual export', async () => {
    const current = harness();
    mocks.request.mockResolvedValue({
      syncSessionToIntegration: {
        provider: 'STRAVA',
        sessionId: 'owned-session',
        state: 'SUCCEEDED',
        externalActivityId: '123',
        error: null,
      },
    });
    const { result } = renderHook(useSyncSessionToIntegration, current);
    await act(async () => {
      await result.current.mutateAsync({ provider: 'STRAVA', sessionId: 'owned-session' });
    });
    expect(mocks.track).toHaveBeenCalledWith(SHARED_EVENTS.SessionExportedToIntegration, {
      integration: 'strava',
      trigger: 'manual',
    });
  });
});
