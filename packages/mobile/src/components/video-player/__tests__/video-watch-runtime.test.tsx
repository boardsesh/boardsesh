// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Look } from '../../../lib/video-watches/watch-look';

// The real queue and the real answer about analytics, with a pretend phone and server around them.
const { phone } = vi.hoisted(() => ({
  phone: {
    account: 'alex' as string | null,
    generation: 1,
    canWatch: true,
    isOffline: false,
    kept: new Map<string, string>(),
    appState: new Set<(next: string) => void>(),
    connection: new Set<() => void>(),
    /** What the server got, and how its switch stands. */
    sent: [] as { from: string | null; looks: readonly Look[] }[],
    isOn: true,
    hasDetail: true,
    asked: 0,
    isDown: false,
    /** Holds back what the server says about the switch, until the test lets it go. */
    gate: null as Promise<void> | null,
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
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: phone.canWatch }),
}));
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
    const { isOn, hasDetail, isDown, gate } = phone;
    await gate;
    if (isDown) {
      throw new Error('No signal');
    }
    return { isOn, hasDetail };
  },
}));

import { grantAnalyticsForTest, grantedConsent } from '../../../../test/consent-fixture';
import { clearAccountScopedCaches } from '../../../lib/account-scoped-caches';
import { updateConsentState } from '../../../lib/consent-state';
import { learnWatchHistoryOnce, videoWatches } from '../../../lib/video-watches/video-watches';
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
    // Another sign-in for every test: what the app heard about their Allow in the one before doesn't count.
    generation: phone.generation + 1,
    canWatch: true,
    isOffline: false,
    sent: [],
    isOn: true,
    hasDetail: true,
    asked: 0,
    isDown: false,
    gate: null,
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

  /** The app starts again. Nobody has said yet what this climber allows, and the server not to which text. */
  async function startsAgain(view: Awaited<ReturnType<typeof starts>>) {
    view.unmount();
    // Another sign-in for the phone, so what it heard before doesn't count.
    phone.generation += 1;
    updateConsentState({ accountResolved: false });
    await starts();
  }
  const isKnown = async () => {
    act(() => updateConsentState({ accountResolved: true, sdkReady: true }));
    await settled();
  };

  it('go at the next start, once the server said that their Allow covers how they watched', async () => {
    const view = await starts();
    await waits('one');
    let answers = () => {};
    phone.gate = new Promise((resolve) => (answers = resolve));
    await startsAgain(view);
    expect(phone.asked).toBe(1);
    await isKnown();
    expect([phone.asked, ids()]).toEqual([2, []]);
    answers();
    await settled();
    expect(phone.sent).toEqual([{ from: 'alex', looks: [look('one')] }]);
  });

  it('go once there is a signal to ask the server with', async () => {
    const view = await starts();
    await waits('one');
    phone.isDown = true;
    phone.isOffline = true;
    await startsAgain(view);
    await isKnown();
    Object.assign(phone, { isDown: false, isOffline: false, asked: 0 });
    act(() => phone.connection.forEach((listener) => listener()));
    await settled();
    expect(phone.asked).toBe(1);
    expect(phone.sent).toEqual([{ from: 'alex', looks: [look('one')] }]);
  });

  it('go without how they watched when their Allow does not cover it any more', async () => {
    const view = await starts();
    await waits('one');
    phone.hasDetail = false;
    await startsAgain(view);
    await isKnown();
    expect(phone.sent).toEqual([{ from: 'alex', looks: [{ id: 'one', watchedAt: look('one').watchedAt }] }]);
  });

  it('lose how they watched on the phone itself when they say no', async () => {
    await starts();
    await waits('one');
    expect(phone.kept.get('looks')).toContain('watchedMs');
    phone.isDown = true;
    act(() => updateConsentState({ record: { ...grantedConsent, analytics: 'denied' } }));
    expect(phone.kept.get('looks')).toContain('one');
    expect(phone.kept.get('looks')).not.toContain('watchedMs');
  });

  it('are gone after signing out, and never go with the next account', async () => {
    const view = await starts();
    await waits('one');
    phone.generation += 1;
    phone.account = null;
    clearAccountScopedCaches();
    view.rerender(<VideoWatchRuntime />);
    expect(phone.kept.has('looks')).toBe(false);
    phone.generation += 1;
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
    phone.generation += 1;
    await starts();
    expect(phone.sent).toEqual([]);
    expect(phone.kept.has('looks')).toBe(false);
  });
});

describe('a history that is off', () => {
  /** It was off when the app started, and then it starts again. */
  async function startsOff() {
    // Without an Allow there is nothing else to ask the server.
    updateConsentState({ record: { ...grantedConsent, analytics: 'denied' } });
    const view = await starts();
    videoWatches.setOff(true);
    phone.isOn = false;
    view.unmount();
    return view;
  }

  it('is asked about once per start, and only where it was off', async () => {
    await startsOff();
    expect(phone.asked).toBe(0);
    const again = await starts();
    expect(phone.asked).toBe(1);
    videoWatches.keep(look('one'), phone.generation);
    expect(videoWatches.thinksItIsOff).toBe(true);
    again.unmount();
    phone.isOn = true;
    await starts();
    expect(phone.asked).toBe(2);
    videoWatches.keep(look('two'), phone.generation);
    videoWatches.flush();
    await settled();
    expect(ids()).toEqual([['two']]);
  });

  it('is on again when they switch it on, also when the start of the app hears "off" after that', async () => {
    await startsOff();
    let answers = () => {};
    phone.gate = new Promise((resolve) => (answers = resolve));
    await starts();
    videoWatches.setOff(false);
    answers();
    await settled();
    expect([phone.asked, videoWatches.thinksItIsOff]).toEqual([1, false]);
  });

  it('stays off when they switch it off, also when the start of the app hears "on" after that', async () => {
    let answers = () => {};
    phone.gate = new Promise((resolve) => (answers = resolve));
    await starts();
    expect(phone.asked).toBe(1);
    videoWatches.setOff(true);
    answers();
    await settled();
    expect(videoWatches.thinksItIsOff).toBe(true);
  });

  it('is learnt once per sign-in by a phone that never knew, tells who listens, and is asked for again after a failure', async () => {
    updateConsentState({ record: { ...grantedConsent, analytics: 'denied' } });
    phone.isOn = false;
    await starts();
    const heard = vi.fn();
    const stop = videoWatches.subscribe(heard);
    phone.isDown = true;
    learnWatchHistoryOnce();
    learnWatchHistoryOnce();
    await settled();
    expect([phone.asked, videoWatches.thinksItIsOff]).toEqual([1, false]);
    phone.isDown = false;
    learnWatchHistoryOnce();
    await settled();
    expect([phone.asked, videoWatches.thinksItIsOff, heard.mock.calls.length]).toEqual([2, true, 1]);
    learnWatchHistoryOnce();
    await settled();
    expect(phone.asked).toBe(2);
    stop();
  });

  it('is not asked about for somebody who can not watch', async () => {
    phone.canWatch = false;
    videoWatches.setOff(true);
    await starts();
    act(() => phone.appState.forEach((listener) => listener('active')));
    expect(phone.asked).toBe(0);
  });
});
