// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { NetInfoState } from '@react-native-community/netinfo';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DownloadRequest } from '../download-lifecycle';
import {
  onAutomaticDownloadReady,
  shouldDeferDownload,
  updateDownloadNetwork,
  useWaitingForWifi,
} from '../automatic-download-network';

const requests = vi.hoisted(() => new Map<string, Pick<DownloadRequest, 'trigger' | 'origin' | 'scopeKey'>>());
const taps = vi.hoisted(() => new Set<string>());
vi.mock('../download-lifecycle', () => ({
  getDownloadRequest: (scopeKey: string) => requests.get(scopeKey),
  getDownloadRequests: () => [...requests.values()],
}));
vi.mock('../../settings', () => ({ getUserStartedDownloads: () => [...taps] }));
vi.mock('@react-native-community/netinfo', () => ({ default: {} }));

const scopeKey = 'kilter:1:5';
const wifi = { type: 'wifi', isConnected: true, details: { isConnectionExpensive: false } } as NetInfoState;

afterEach(() => {
  cleanup();
  updateDownloadNetwork(null);
  requests.clear();
  taps.clear();
});

describe('mobile board download admission', () => {
  it.each(['auto-download-all', 'adopt-auto', 'owned-wall'])(
    'holds %s until a known unmetered connection',
    (trigger) => {
      requests.set(scopeKey, { scopeKey, trigger, origin: 'requested' });
      const { result } = renderHook(() => useWaitingForWifi(scopeKey));
      expect(result.current).toBe(true);
      act(() => updateDownloadNetwork({ type: 'unknown', isConnected: true, details: null } as NetInfoState));
      expect(result.current).toBe(true);
      act(() => updateDownloadNetwork({ ...wifi, isConnected: false } as NetInfoState));
      expect(result.current).toBe(true);
      act(() => updateDownloadNetwork(wifi));
      expect(result.current).toBe(false);
      act(() => updateDownloadNetwork({ ...wifi, type: 'cellular' } as NetInfoState));
      expect(result.current).toBe(true);
    },
  );

  it.each(['toggle', 'download-all', 'adopt-confirmed', 'retry', 'unknown'])(
    'keeps a deliberate %s tap available',
    (trigger) => {
      requests.set(scopeKey, { scopeKey, trigger, origin: 'requested' });
      const wake = vi.fn();
      const unsubscribe = onAutomaticDownloadReady(wake);
      expect(shouldDeferDownload(scopeKey)).toBe(false);
      updateDownloadNetwork(wifi);
      expect(wake).not.toHaveBeenCalled();
      unsubscribe();
    },
  );

  it('wakes once after deferral without a request, even if reconciliation timed out', () => {
    const wake = vi.fn();
    const unsubscribe = onAutomaticDownloadReady(wake);
    const { unmount } = renderHook(() => useWaitingForWifi(scopeKey));
    act(() => updateDownloadNetwork(wifi));
    expect(wake).not.toHaveBeenCalled();
    unmount();
    updateDownloadNetwork(null);
    expect(shouldDeferDownload(scopeKey)).toBe(true);
    updateDownloadNetwork(wifi);
    updateDownloadNetwork({ ...wifi, type: 'cellular' } as NetInfoState);
    updateDownloadNetwork(wifi);
    expect(wake).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it('uses the persisted tap when a launch loses the request ledger', () => {
    expect(shouldDeferDownload(scopeKey)).toBe(true);
    taps.add(scopeKey);
    expect(shouldDeferDownload(scopeKey)).toBe(false);
    updateDownloadNetwork(null);
    requests.set(scopeKey, { scopeKey, trigger: 'unknown', origin: 'recovered' });
    expect(shouldDeferDownload(scopeKey)).toBe(false);
    taps.clear();
    expect(shouldDeferDownload(scopeKey)).toBe(true);
    const wake = vi.fn();
    const unsubscribe = onAutomaticDownloadReady(wake);
    updateDownloadNetwork(wifi);
    expect(wake).toHaveBeenCalledOnce();
    unsubscribe();
  });
});
