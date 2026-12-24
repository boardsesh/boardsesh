import { beforeEach, describe, expect, it, vi } from 'vitest';

type Network = { type: string; details: { isConnectionExpensive?: boolean } | null };
const phone = vi.hoisted(() => ({
  network: null as ((network: Network) => void) | null,
  app: null as (() => void) | null,
  connectivity: null as (() => void) | null,
  appState: 'active',
  offline: false,
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: (listener: (network: Network) => void) => {
      phone.network = listener;
      return () => (phone.network = null);
    },
  },
}));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return phone.appState;
    },
    addEventListener: (_: string, listener: () => void) => {
      phone.app = listener;
      return { remove: () => (phone.app = null) };
    },
  },
}));
vi.mock('../../connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: phone.offline }),
  subscribeConnectivity: (listener: () => void) => {
    phone.connectivity = listener;
    return () => (phone.connectivity = null);
  },
}));
import { watchPhone } from '../phone-state';

const wifi: Network = { type: 'wifi', details: { isConnectionExpensive: false } };
beforeEach(() => {
  phone.appState = 'active';
  phone.offline = false;
});

describe('watchPhone', () => {
  it('says nothing before it knows the network, then only what changed', () => {
    const heard = vi.fn();
    const stop = watchPhone(heard);
    phone.connectivity?.();
    phone.app?.();
    expect(heard).not.toHaveBeenCalled();
    phone.network?.(wifi);
    phone.network?.({ ...wifi });
    expect(heard.mock.calls).toEqual([[{ online: true, metered: false, front: true }]]);

    phone.appState = 'inactive';
    phone.app?.();
    expect(heard).toHaveBeenCalledTimes(1);
    phone.appState = 'background';
    phone.app?.();
    phone.offline = true;
    phone.connectivity?.();
    expect(heard).toHaveBeenLastCalledWith({ online: false, metered: false, front: false });
    stop();
    expect([phone.network, phone.app, phone.connectivity]).toEqual([null, null, null]);
  });

  it.each<[string, Network, boolean]>([
    ['mobile data', { type: 'cellular', details: {} }, true],
    ['a hotspot', { type: 'wifi', details: { isConnectionExpensive: true } }, true],
    ['Wi-Fi', wifi, false],
    ['no network', { type: 'none', details: null }, false],
  ])('knows whether %s costs money', (_, network, metered) => {
    const heard = vi.fn();
    watchPhone(heard);
    phone.network?.(network);
    expect(heard).toHaveBeenCalledWith(expect.objectContaining({ metered }));
  });
});
