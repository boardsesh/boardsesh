// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MoonBoardImportState, MoonBoardImportStatus } from '../../../lib/moonboard-import/moonboard-import-api';

const api = vi.hoisted(() => ({ fetchStatus: vi.fn() }));
const ctrl = vi.hoisted(() => ({ enabled: true, authenticated: true, userId: 'user-1' as string | undefined }));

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
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: ctrl.userId, isLoading: false }),
}));

const { MoonBoardImportStatusPoller } = await import('../MoonBoardImportStatusPoller');
const { watchMoonBoardImportCompletion } = await import('../../../lib/moonboard-import/moonboard-import-completion');
const { MOONBOARD_IMPORT_POLL_MS } = await import('../../../lib/moonboard-import/use-moonboard-import-status');
const { MOONBOARD_IMPORT_STATUS_QUERY_KEY } = await import('../../../lib/moonboard-import/moonboard-import-query-keys');
const { getSetting, resetAllSettings, setSetting, subscribeSettings } = await import('../../../settings/hooks');
const { MOONBOARD_IMPORT_UNDER_WAY_LIMIT, recordMoonBoardImportUnderWay, withMoonBoardImportUnderWay } =
  await import('../../../lib/moonboard-import/moonboard-import-under-way');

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
  ctrl.userId = 'user-1';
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
    expect(getSetting('moonboardImportUnderWayFor')).toEqual(['user-1']);

    await advance(MOONBOARD_IMPORT_POLL_MS);
    expect(api.fetchStatus).toHaveBeenCalledTimes(1);
    expect(refreshes()).toBe(1);
    expect(getSetting('moonboardImportUnderWayFor')).toEqual([]);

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

  describe('after a relaunch', () => {
    it('reads once for an import left under way, then refreshes once when it finished', async () => {
      // First launch: the copy starts, then the app is closed while it runs.
      const first = renderRoot();
      act(() => {
        first.queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, statusOf('running'));
      });
      first.unmount();
      first.queryClient.clear();
      expect(getSetting('moonboardImportUnderWayFor')).toEqual(['user-1']);

      // Relaunch: an empty cache, and the copy has finished meanwhile.
      const next = renderRoot();
      await advance(0);
      expect(api.fetchStatus).toHaveBeenCalledTimes(1);
      expect(next.refreshes()).toBe(1);
      expect(getSetting('moonboardImportUnderWayFor')).toEqual([]);

      await advance(MOONBOARD_IMPORT_POLL_MS * 4);
      expect(api.fetchStatus).toHaveBeenCalledTimes(1);
      expect(next.refreshes()).toBe(1);
    });

    it('hands a copy still running over to the poll', async () => {
      setSetting('moonboardImportUnderWayFor', ['user-1']);
      api.fetchStatus.mockResolvedValueOnce(statusOf('running'));
      const { refreshes } = renderRoot();
      await advance(0);
      expect(api.fetchStatus).toHaveBeenCalledTimes(1);
      expect(refreshes()).toBe(0);
      await advance(MOONBOARD_IMPORT_POLL_MS);
      expect(api.fetchStatus).toHaveBeenCalledTimes(2);
      expect(refreshes()).toBe(1);
    });

    it('recovers after the initial read and retry fail without remounting', async () => {
      setSetting('moonboardImportUnderWayFor', ['user-1']);
      api.fetchStatus
        .mockRejectedValueOnce(new Error('offline'))
        .mockRejectedValueOnce(new Error('still offline'))
        .mockRejectedValueOnce(new Error('backend still unavailable'))
        .mockRejectedValueOnce(new Error('retry also unavailable'))
        .mockResolvedValueOnce(statusOf('running'));
      const { queryClient, refreshes } = renderRoot();

      await advance(1000);
      expect(api.fetchStatus).toHaveBeenCalledTimes(2);
      expect(queryClient.getQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY)).toBeUndefined();
      expect(getSetting('moonboardImportUnderWayFor')).toEqual(['user-1']);

      // Exhausting the request's retry budget must not strand the root observer.
      await advance(MOONBOARD_IMPORT_POLL_MS - 1);
      expect(api.fetchStatus).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(api.fetchStatus).toHaveBeenCalledTimes(3);
      await advance(1000);
      expect(api.fetchStatus).toHaveBeenCalledTimes(4);
      expect(queryClient.getQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY)).toBeUndefined();
      await advance(MOONBOARD_IMPORT_POLL_MS);
      expect(api.fetchStatus).toHaveBeenCalledTimes(5);
      expect(refreshes()).toBe(0);

      await advance(MOONBOARD_IMPORT_POLL_MS);
      expect(api.fetchStatus).toHaveBeenCalledTimes(6);
      expect(refreshes()).toBe(1);
      expect(getSetting('moonboardImportUnderWayFor')).toEqual([]);
      await advance(MOONBOARD_IMPORT_POLL_MS * 4);
      expect(api.fetchStatus).toHaveBeenCalledTimes(6);
      expect(refreshes()).toBe(1);
    });

    it('waits in the background and recovers a failed bootstrap on foreground', async () => {
      setSetting('moonboardImportUnderWayFor', ['user-1']);
      focusManager.setFocused(false);
      api.fetchStatus.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('still offline'));
      const { refreshes } = renderRoot();
      await advance(MOONBOARD_IMPORT_POLL_MS * 4);
      expect(api.fetchStatus).not.toHaveBeenCalled();

      act(() => focusManager.setFocused(true));
      await advance(1000);
      expect(api.fetchStatus).toHaveBeenCalledTimes(2);
      act(() => focusManager.setFocused(false));
      await advance(MOONBOARD_IMPORT_POLL_MS * 4);
      expect(api.fetchStatus).toHaveBeenCalledTimes(2);

      act(() => focusManager.setFocused(true));
      await advance(0);
      expect(api.fetchStatus).toHaveBeenCalledTimes(3);
      expect(refreshes()).toBe(1);
      expect(getSetting('moonboardImportUnderWayFor')).toEqual([]);
      await advance(MOONBOARD_IMPORT_POLL_MS * 2);
      expect(api.fetchStatus).toHaveBeenCalledTimes(3);
    });

    it('does not let a late recovery response restart polling for the next account', async () => {
      setSetting('moonboardImportUnderWayFor', ['user-1']);
      let resolveStatus: (status: MoonBoardImportStatus) => void = () => {
        throw new Error('recovery request has not started');
      };
      const recoveryResponse = new Promise<MoonBoardImportStatus>((resolve) => {
        resolveStatus = resolve;
      });
      api.fetchStatus
        .mockRejectedValueOnce(new Error('offline'))
        .mockRejectedValueOnce(new Error('still offline'))
        .mockReturnValueOnce(recoveryResponse);
      const { queryClient, refreshes, rerender } = renderRoot();
      await advance(1000 + MOONBOARD_IMPORT_POLL_MS);
      expect(api.fetchStatus).toHaveBeenCalledTimes(3);

      ctrl.authenticated = false;
      rerender(
        <QueryClientProvider client={queryClient}>
          <MoonBoardImportStatusPoller />
        </QueryClientProvider>,
      );
      // AuthProvider clears the shared cache before the next account signs in.
      act(() => queryClient.clear());
      ctrl.authenticated = true;
      ctrl.userId = 'user-2';
      rerender(
        <QueryClientProvider client={queryClient}>
          <MoonBoardImportStatusPoller />
        </QueryClientProvider>,
      );
      await act(async () => resolveStatus(statusOf('complete')));
      await advance(MOONBOARD_IMPORT_POLL_MS * 4);

      expect(api.fetchStatus).toHaveBeenCalledTimes(3);
      expect(queryClient.getQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY)).toBeUndefined();
      expect(refreshes()).toBe(0);
      expect(getSetting('moonboardImportUnderWayFor')).toEqual(['user-1']);
    });

    it('sends no request for an account with nothing under way', async () => {
      setSetting('moonboardImportUnderWayFor', ['user-2']);
      renderRoot();
      await advance(MOONBOARD_IMPORT_POLL_MS * 4);
      expect(api.fetchStatus).not.toHaveBeenCalled();
    });

    it('waits for the account id before deciding', async () => {
      setSetting('moonboardImportUnderWayFor', ['user-1']);
      ctrl.userId = undefined;
      const { rerender, queryClient } = renderRoot();
      await advance(MOONBOARD_IMPORT_POLL_MS);
      expect(api.fetchStatus).not.toHaveBeenCalled();
      ctrl.userId = 'user-1';
      rerender(
        <QueryClientProvider client={queryClient}>
          <MoonBoardImportStatusPoller />
        </QueryClientProvider>,
      );
      await advance(0);
      expect(api.fetchStatus).toHaveBeenCalledTimes(1);
    });
  });

  describe('the under-way record', () => {
    it('lists an account last, once, and keeps the newest few', () => {
      expect(withMoonBoardImportUnderWay(['a', 'b'], 'a', true)).toEqual(['b', 'a']);
      expect(withMoonBoardImportUnderWay(['a', 'b'], 'a', false)).toEqual(['b']);
      const full = Array.from({ length: MOONBOARD_IMPORT_UNDER_WAY_LIMIT }, (_, index) => `user-${index}`);
      const next = withMoonBoardImportUnderWay(full, 'user-new', true);
      expect(next).toHaveLength(MOONBOARD_IMPORT_UNDER_WAY_LIMIT);
      expect(next[0]).toBe('user-1');
      expect(next.at(-1)).toBe('user-new');
    });

    it('writes only when the answer changes', () => {
      const writes = vi.fn();
      const unsubscribe = subscribeSettings(writes);
      recordMoonBoardImportUnderWay('user-1', true);
      recordMoonBoardImportUnderWay('user-1', true);
      recordMoonBoardImportUnderWay('user-1', false);
      recordMoonBoardImportUnderWay('user-1', false);
      unsubscribe();
      expect(writes).toHaveBeenCalledTimes(2);
    });
  });
});
