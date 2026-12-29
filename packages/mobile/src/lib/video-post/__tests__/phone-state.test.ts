import { beforeEach, describe, expect, it, vi } from 'vitest';

type Network = { type: string; details: { isConnectionExpensive?: boolean } | null };
const phone = vi.hoisted(() => ({
  network: null as ((network: Network) => void) | null,
  app: null as (() => void) | null,
  connectivity: null as (() => void) | null,
  appState: 'active',
  offline: false,
  /** What the library knows before anybody asks. It tells that while it is still subscribing. */
  known: null as Network | null,
  keptRunning: false,
  keptRunningListener: null as (() => void) | null,
}));
// Posting is on the shared card, or not (`share-work.ts`): a task held only by the check of how videos end is not.
vi.mock('../../background-work/shared-work', () => ({
  postingWork: {
    isOnCard: () => phone.keptRunning,
    onCardChange: (listener: () => void) => {
      phone.keptRunningListener = listener;
      return () => (phone.keptRunningListener = null);
    },
  },
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: (listener: (network: Network) => void) => {
      phone.network = listener;
      if (phone.known) {
        listener(phone.known);
      }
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
import { postingPause } from '../posting-pause';

const wifi: Network = { type: 'wifi', details: { isConnectionExpensive: false } };
beforeEach(() => {
  phone.appState = 'active';
  phone.offline = false;
  phone.known = null;
  phone.keptRunning = false;
});
/** The listener hears nothing before the one who subscribed has the way to stop. */
const subscribed = () => Promise.resolve();

describe('watchPhone', () => {
  it('says nothing before it knows the network, then only what changed', async () => {
    const heard = vi.fn();
    const stop = watchPhone(heard);
    await subscribed();
    phone.connectivity?.();
    phone.app?.();
    expect(heard).not.toHaveBeenCalled();
    phone.network?.(wifi);
    phone.network?.({ ...wifi });
    expect(heard.mock.calls).toEqual([[{ online: true, metered: false, front: true, keptRunning: false }]]);

    phone.appState = 'inactive';
    phone.app?.();
    expect(heard).toHaveBeenCalledTimes(1);
    phone.appState = 'background';
    phone.app?.();
    phone.offline = true;
    phone.connectivity?.();
    expect(heard).toHaveBeenLastCalledWith({ online: false, metered: false, front: false, keptRunning: false });
    stop();
    expect([phone.network, phone.app, phone.connectivity, phone.keptRunningListener]).toEqual([null, null, null, null]);
  });

  it('tells when the system starts and stops keeping the app running', async () => {
    const heard = vi.fn();
    watchPhone(heard);
    await subscribed();
    phone.network?.(wifi);
    phone.appState = 'background';
    phone.app?.();
    phone.keptRunning = true;
    phone.keptRunningListener?.();
    phone.keptRunningListener?.();
    expect(heard).toHaveBeenCalledTimes(3);
    expect(heard).toHaveBeenLastCalledWith({ online: true, metered: false, front: false, keptRunning: true });
    phone.keptRunning = false;
    phone.keptRunningListener?.();
    expect(heard).toHaveBeenLastCalledWith(expect.objectContaining({ keptRunning: false }));
  });

  it.each<[string, Network, boolean]>([
    ['mobile data', { type: 'cellular', details: {} }, true],
    ['a hotspot on Android', { type: 'wifi', details: { isConnectionExpensive: true } }, true],
    ['Wi-Fi', wifi, false],
    // In between two networks. The next one may well be mobile data.
    ['no network', { type: 'none', details: null }, true],
    ['a network that is not known yet', { type: 'unknown', details: null }, true],
  ])('knows whether %s may cost money', async (_, network, metered) => {
    const heard = vi.fn();
    watchPhone(heard);
    await subscribed();
    phone.network?.(network);
    expect(heard).toHaveBeenCalledWith(expect.objectContaining({ metered }));
  });

  it('never calls back before it has returned the way to stop, and never after that was used', async () => {
    phone.known = wifi;
    const heard = vi.fn();
    const stop = watchPhone(heard);
    expect(heard).not.toHaveBeenCalled();
    await subscribed();
    expect(heard).toHaveBeenCalledTimes(1);
    const late = phone.network;
    stop();
    late?.({ type: 'cellular', details: {} });
    expect(heard).toHaveBeenCalledTimes(1);

    watchPhone(heard)();
    await subscribed();
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('takes a pause by the climber for being away, in the app and kept running', async () => {
    phone.known = wifi;
    phone.keptRunning = true;
    const heard = vi.fn();
    const stop = watchPhone(heard);
    await subscribed();
    postingPause.start();
    expect(heard).toHaveBeenLastCalledWith({ online: true, metered: false, front: false, keptRunning: false });
    postingPause.lift();
    expect(heard).toHaveBeenLastCalledWith({ online: true, metered: false, front: true, keptRunning: true });
    stop();
    postingPause.start();
    expect(heard).toHaveBeenCalledTimes(3);
    postingPause.lift();
  });
});
