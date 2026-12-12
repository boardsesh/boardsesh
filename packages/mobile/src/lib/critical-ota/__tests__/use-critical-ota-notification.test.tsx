// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { useCriticalOtaNotification } from '../use-critical-ota-notification';

const controls = vi.hoisted(() => ({ focused: true, sessionId: null as string | null }));
const mocks = vi.hoisted(() => ({ request: vi.fn(), getPreference: vi.fn(), setPreference: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => controls.focused }));
vi.mock('expo-updates', () => ({ isEnabled: true }));
vi.mock('../../app-visibility', () => ({ useIsAppActive: () => true }));
vi.mock('../../../providers/launch-ready-context', () => ({ useLaunchReady: () => true }));
vi.mock('../../../providers/queue-provider', () => ({ useQueueSessionId: () => ({ sessionId: controls.sessionId }) }));
vi.mock('../../release-context', () => ({
  readMobileReleaseContext: () => ({
    channel: 'production',
    branch: 'production',
    runtimeVersion: 'a'.repeat(40),
    updateId: null,
    isEmbeddedLaunch: true,
  }),
}));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../preference-store', () => ({ getPreference: mocks.getPreference, setPreference: mocks.setPreference }));

const first = {
  updateId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  runtimeVersion: 'a'.repeat(40),
  publishedAt: '2026-12-08T00:00:00.000Z',
};
let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client }, children);
}
beforeEach(() => {
  vi.stubGlobal('__DEV__', false);
  controls.focused = true;
  controls.sessionId = null;
  mocks.getPreference.mockReset().mockResolvedValue(null);
  mocks.setPreference.mockReset().mockResolvedValue(undefined);
  mocks.request.mockReset().mockResolvedValue({ criticalOtaNotification: first });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});

describe('critical OTA notification lifecycle', () => {
  it('waits for onboarding and sessions, then queries the installed runtime', async () => {
    controls.sessionId = 'climbing';
    const hook = renderHook(() => useCriticalOtaNotification(true), { wrapper });
    expect(mocks.request).not.toHaveBeenCalled();
    controls.sessionId = null;
    hook.rerender();
    await waitFor(() => expect(hook.result.current.announcement).toEqual(first));
    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({
        variables: {
          platform: 'ios',
          runtimeVersion: 'a'.repeat(40),
          runningUpdateId: null,
        },
      }),
    );
  });
  it('persists dismissal for this target but permits a later critical fix', async () => {
    const hook = renderHook(() => useCriticalOtaNotification(true), { wrapper });
    await waitFor(() => expect(hook.result.current.announcement).toEqual(first));
    act(() => hook.result.current.dismiss());
    expect(hook.result.current.announcement).toBeNull();
    expect(mocks.setPreference).toHaveBeenCalledWith('criticalOtaDismissedUpdateV1', first.updateId);
    const second = { ...first, updateId: '11111111-2222-4333-8444-555555555555' };
    await act(async () => {
      client.setQueryData(['criticalOtaNotification', 'ios', 'a'.repeat(40), null], second);
    });
    await waitFor(() => expect(hook.result.current.announcement).toEqual(second));
  });
  it('suppresses saved dismissals and optional query failures', async () => {
    mocks.getPreference.mockResolvedValue(first.updateId);
    const hook = renderHook(() => useCriticalOtaNotification(true), { wrapper });
    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    expect(hook.result.current.announcement).toBeNull();
    mocks.request.mockRejectedValue(new Error('Older backend'));
    await act(async () => {
      await client.invalidateQueries();
    });
    expect(hook.result.current.announcement).toBeNull();
  });
  it('retries a failed preference read on the next focus', async () => {
    mocks.getPreference.mockRejectedValueOnce(new Error('Storage unavailable')).mockResolvedValue(null);
    const hook = renderHook(() => useCriticalOtaNotification(true), { wrapper });
    await act(async () => {});
    expect(mocks.request).not.toHaveBeenCalled();
    controls.focused = false;
    hook.rerender();
    controls.focused = true;
    hook.rerender();
    await waitFor(() => expect(hook.result.current.announcement).toEqual(first));
  });
});
