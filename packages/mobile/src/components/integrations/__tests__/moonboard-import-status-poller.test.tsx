// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MoonBoardImportState, MoonBoardImportStatus } from '../../../lib/moonboard-import/moonboard-import-api';

const api = vi.hoisted(() => ({ fetchStatus: vi.fn() }));
const ctrl = vi.hoisted(() => ({ enabled: true, authenticated: true }));

vi.mock('../../../lib/auth-interceptor', () => ({ authenticatedFetch: vi.fn() }));
vi.mock('../../../lib/env', () => ({ BACKEND_URL: 'https://backend.test' }));
vi.mock('../../../lib/moonboard-import/moonboard-import-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/moonboard-import/moonboard-import-api')>();
  return { ...actual, fetchMoonBoardImportStatus: api.fetchStatus };
});
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: ctrl.authenticated }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useMoonBoardLogbookImportEnabled: () => ctrl.enabled,
}));

const { MoonBoardImportStatusPoller } = await import('../MoonBoardImportStatusPoller');
const { watchMoonBoardImportCompletion } = await import('../../../lib/moonboard-import/moonboard-import-completion');
const { MOONBOARD_IMPORT_POLL_MS } = await import('../../../lib/moonboard-import/use-moonboard-import-status');
const { MOONBOARD_IMPORT_STATUS_QUERY_KEY } = await import('../../../lib/moonboard-import/moonboard-import-query-keys');
const { resetAllSettings } = await import('../../../settings/hooks');

function statusOf(state: MoonBoardImportState): MoonBoardImportStatus {
  return {
    linked: state !== 'complete',
    importOpen: true,
    import: {
      requestId: 'request-1',
      status: state,
      requestedAt: '2026-12-01T10:00:00.000Z',
      completedAt: state === 'complete' ? '2026-12-01T11:00:00.000Z' : null,
      reason: null,
    },
  };
}

/** The app as the review left it: the QueryClient's completion watcher on, the poller at the root, no screen. */
function renderRoot() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  watchMoonBoardImportCompletion(queryClient);
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const refreshes = () => invalidate.mock.calls.filter(([filters]) => filters?.queryKey?.[0] === 'userTicks').length;
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <MoonBoardImportStatusPoller />
    </QueryClientProvider>,
  );
  return { ...rendered, queryClient, refreshes };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  resetAllSettings();
  ctrl.enabled = true;
  ctrl.authenticated = true;
  api.fetchStatus.mockReset().mockResolvedValue(statusOf('complete'));
});

afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

describe('MoonBoardImportStatusPoller', () => {
  it('refreshes the logbook once when a copy finishes after its screen closed', async () => {
    const { queryClient, refreshes } = renderRoot();
    // The screen's "Copy everything over" answer, then the screen closed: no other observer.
    act(() => {
      queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, statusOf('pending'));
    });
    expect(api.fetchStatus).not.toHaveBeenCalled();

    await advance(MOONBOARD_IMPORT_POLL_MS);
    expect(api.fetchStatus).toHaveBeenCalledTimes(1);
    expect(refreshes()).toBe(1);

    // Settled: no more polls, no second refresh.
    await advance(MOONBOARD_IMPORT_POLL_MS * 4);
    expect(api.fetchStatus).toHaveBeenCalledTimes(1);
    expect(refreshes()).toBe(1);
  });

  it('keeps polling while the copy runs', async () => {
    api.fetchStatus.mockResolvedValueOnce(statusOf('running')).mockResolvedValueOnce(statusOf('retryable'));
    const { queryClient, refreshes } = renderRoot();
    act(() => {
      queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, statusOf('pending'));
    });
    await advance(MOONBOARD_IMPORT_POLL_MS * 2);
    expect(api.fetchStatus).toHaveBeenCalledTimes(2);
    expect(refreshes()).toBe(0);
    await advance(MOONBOARD_IMPORT_POLL_MS);
    expect(api.fetchStatus).toHaveBeenCalledTimes(3);
    expect(refreshes()).toBe(1);
  });

  it('asks nothing while no import is under way in the cache', async () => {
    const { queryClient } = renderRoot();
    await advance(MOONBOARD_IMPORT_POLL_MS * 4);
    act(() => {
      queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, statusOf('complete'));
    });
    await advance(MOONBOARD_IMPORT_POLL_MS * 4);
    expect(api.fetchStatus).not.toHaveBeenCalled();
  });

  it('does not poll in the background, and reads again on coming back', async () => {
    const { queryClient, refreshes } = renderRoot();
    act(() => {
      queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, statusOf('pending'));
    });
    act(() => {
      focusManager.setFocused(false);
    });
    await advance(MOONBOARD_IMPORT_POLL_MS * 4);
    expect(api.fetchStatus).not.toHaveBeenCalled();

    act(() => {
      focusManager.setFocused(true);
    });
    await advance(0);
    expect(api.fetchStatus).toHaveBeenCalledTimes(1);
    expect(refreshes()).toBe(1);
  });

  it.each([
    ['signed out', { enabled: true, authenticated: false }],
    ['switched off', { enabled: false, authenticated: true }],
  ])('does nothing while %s', async (_label, state) => {
    Object.assign(ctrl, state);
    const { queryClient } = renderRoot();
    act(() => {
      queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, statusOf('pending'));
    });
    await advance(MOONBOARD_IMPORT_POLL_MS * 4);
    expect(api.fetchStatus).not.toHaveBeenCalled();
  });
});
