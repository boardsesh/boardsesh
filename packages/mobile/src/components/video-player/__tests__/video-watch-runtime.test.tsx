// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Look } from '../../../lib/video-watches/watch-look';

// The real queue and the real answer about analytics, with a pretend phone and server around them.
const { phone } = vi.hoisted(() => ({
  phone: {
    account: 'alex' as string | null,
    generation: 1,
    isOffline: false,
    kept: new Map<string, string>(),
    appState: new Set<(next: string) => void>(),
    connection: new Set<() => void>(),
    /** What the server got, and how its switch stands. */
    sent: [] as { from: string | null; looks: readonly Look[] }[],
    isOn: true,
    asked: 0,
    isDown: false,
  },
}));
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_name: string, listener: (next: string) => void) => {
      phone.appState.add(listener);
      return { remove: () => phone.appState.delete(listener) };
    },
  },
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => phone.kept.get(key),
    set: (key: string, text: string) => void phone.kept.set(key, text),
    remove: (key: string) => phone.kept.delete(key),
  }),
}));
vi.mock('../../../lib/auth-store', () => ({ captureAuthCredentialGeneration: () => phone.generation }));
vi.mock('../../../lib/is-signed-in-as', () => ({ isSignedInAs: async (account: string) => account === phone.account }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => phone.generation }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: phone.account }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: phone.account !== null }) }));
vi.mock('../../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: phone.isOffline }),
  subscribeConnectivity: (listener: () => void) => {
    phone.connection.add(listener);
    return () => phone.connection.delete(listener);
  },
}));
vi.mock('../../../lib/video-watches/watch-requests', () => ({
  sendLooks: async (looks: readonly Look[]) => {
    if (phone.isDown) {
      throw new Error('No signal');
    }
    phone.sent.push({ from: phone.account, looks });
  },
  watchHistory: async () => {
    phone.asked += 1;
    return { isOn: phone.isOn, hasDetail: false };
  },
}));

import { grantAnalyticsForTest, grantedConsent } from '../../../../test/consent-fixture';
import { clearAccountScopedCaches } from '../../../lib/account-scoped-caches';
import { updateConsentState } from '../../../lib/consent-state';
import { videoWatches } from '../../../lib/video-watches/video-watches';
import { VideoWatchRuntime } from '../VideoWatchRuntime';

const look = (id: string): Look => ({
  id,
  watchedAt: '2026-12-25T18:00:00.000Z',
  furthestMs: 4000,
  watchedMs: 5000,
  replays: 0,
  slowedDown: false,
  openedClimb: false,
  putOnBoard: false,
});
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
/** The app starts, or this account signs in. */
async function starts() {
  const view = render(<VideoWatchRuntime />);
  await settled();
  return view;
}
const ids = () => phone.sent.map(({ looks }) => looks.map(({ id }) => id));
/** Watched without a signal, so it waits on the phone. */
async function waits(id: string) {
  phone.isDown = true;
  videoWatches.keep(look(id), phone.generation);
  videoWatches.flush();
  await settled();
  phone.isDown = false;
}

beforeEach(() => {
  videoWatches.forget();
  phone.kept.clear();
  phone.appState.clear();
  phone.connection.clear();
  Object.assign(phone, {
    account: 'alex',
    generation: 1,
    isOffline: false,
    sent: [],
    isOn: true,
    asked: 0,
    isDown: false,
  });
  grantAnalyticsForTest();
});
afterEach(cleanup);

describe('looks that wait on the phone', () => {
  it('go when they come back to the app, and not for a glance at something else', async () => {
    await starts();
    await waits('one');
    act(() => phone.appState.forEach((listener) => listener('inactive')));
    await settled();
    expect(ids()).toEqual([]);
    act(() => phone.appState.forEach((listener) => listener('active')));
    await settled();
    expect(ids()).toEqual([['one']]);
  });

  it('go once there is a signal again', async () => {
    await starts();
    await waits('one');
    const tells = async (isOffline: boolean) => {
      phone.isOffline = isOffline;
      act(() => phone.connection.forEach((listener) => listener()));
      await settled();
    };
    await tells(true);
    expect(ids()).toEqual([]);
    await tells(false);
    expect(ids()).toEqual([['one']]);
  });

  it('go at the next start, once this phone knows their answer about analytics', async () => {
    const view = await starts();
    await waits('one');
    view.unmount();
    updateConsentState({ accountResolved: false });
    await starts();
    expect(ids()).toEqual([]);
    act(() => updateConsentState({ accountResolved: true, sdkReady: true }));
    await settled();
    expect(phone.sent).toEqual([{ from: 'alex', looks: [look('one')] }]);
  });

  it('lose how they watched on the phone itself when they say no', async () => {
    await starts();
    await waits('one');
    expect(phone.kept.get('looks')).toContain('watchedMs');
    act(() => updateConsentState({ record: { ...grantedConsent, analytics: 'denied' } }));
    expect(phone.kept.get('looks')).toContain('one');
    expect(phone.kept.get('looks')).not.toContain('watchedMs');
  });

  it('are gone after signing out, and never go with the next account', async () => {
    const view = await starts();
    await waits('one');
    phone.generation = 2;
    phone.account = null;
    clearAccountScopedCaches();
    view.rerender(<VideoWatchRuntime />);
    expect(phone.kept.has('looks')).toBe(false);
    phone.generation = 3;
    phone.account = 'blake';
    view.rerender(<VideoWatchRuntime />);
    await settled();
    act(() => phone.appState.forEach((listener) => listener('active')));
    await settled();
    expect(phone.sent).toEqual([]);
  });

  it('are not sent by another account that finds them, when signing out went wrong', async () => {
    const view = await starts();
    await waits('one');
    view.unmount();
    phone.account = 'blake';
    phone.generation = 2;
    await starts();
    expect(phone.sent).toEqual([]);
    expect(phone.kept.has('looks')).toBe(false);
  });
});

describe('a history that is off', () => {
  it('is asked about once per start, and only where it was off', async () => {
    const view = await starts();
    expect(phone.asked).toBe(0);
    videoWatches.setOff(true);
    phone.isOn = false;
    view.unmount();
    const again = await starts();
    expect(phone.asked).toBe(1);
    videoWatches.keep(look('one'), 1);
    expect(videoWatches.thinksItIsOff).toBe(true);
    again.unmount();
    phone.isOn = true;
    await starts();
    expect(phone.asked).toBe(2);
    videoWatches.keep(look('two'), 1);
    videoWatches.flush();
    await settled();
    expect(ids()).toEqual([['two']]);
  });
});
