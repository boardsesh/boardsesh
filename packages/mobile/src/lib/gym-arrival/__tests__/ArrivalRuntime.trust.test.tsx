// @vitest-environment jsdom
// Whose a finding is, how long it stands, and when it may be acted on.
import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  boardAtB,
  change,
  found,
  goTo,
  hear,
  mine,
  open,
  SCAN_MS,
  scans,
  secondAtB,
  TO_FIRST_ANSWER_MS,
  setUpArrivalRuntimeWorld,
  wait,
} from './arrival-runtime-driver';
import { ARRIVAL_MAX_SERIALS } from '../arrival-rows';
import { clearArrival, getArrival, getArrivalVisit } from '../arrival-store';
import { SERIAL_SETTLE_MS } from '../use-arrival-lookup';
import { currentBleScanOwner, noteBleScanStarted } from '../../ble/ble-scan-slot';
import { BOARD_SCAN_COOLDOWN_MS, MIN_TRUSTED_LISTEN_MS, reusableAppOpenScan } from '../../ble/recent-board-scan';
import { invalidateCredentialSnapshots } from '../../privacy/privacy-cache';
import { normalizeBoardDeviceId } from '../../ble/recognized-board-devices-store';
import { radio, world } from './arrival-runtime-harness';

setUpArrivalRuntimeWorld();
describe('a kill switch flipped mid-scan', () => {
  it.each(['gym-arrival-kill', 'picker-auto-scan-kill'])(
    '%s stops the radio and takes the finding down',
    async (flag) => {
      await open();
      hear('222');
      await wait(TO_FIRST_ANSWER_MS);
      expect(found()).not.toBeNull();
      await change({ flags: { [flag]: true } });
      expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
      expect(currentBleScanOwner()).toBeNull();
      expect(found()).toBeNull();
    },
  );
});

describe('sign-out', () => {
  it('ends it, also when the store is cleared while the scan is still mounted', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).not.toBeNull();
    // AuthProvider clears what this phone remembers before anything unmounts.
    act(() => clearArrival());
    world.lookup.boards = [boardAtB, secondAtB];
    hear('333');
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).toBeNull();
    expect(getArrivalVisit('me')).toBeNull();
    await change({ isAuthenticated: false, viewerUserId: null });
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    expect(found()).toBeNull();
  });

  /** Past the cooldown, so the app listens again. */
  async function openAgain() {
    await goTo('background');
    await wait(60_000);
    await goTo('active');
    await wait(100);
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
  }

  it('looks again after a new sign-in overtook it and nothing unmounted', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    act(() => clearArrival());
    // storeTokens, for the next sign-in.
    act(() => invalidateCredentialSnapshots());
    // The scan that was running belongs to the account that left.
    world.lookup.boards = [boardAtB, secondAtB];
    hear('333');
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    expect(getArrivalVisit('me')).toBeNull();
    world.lookup.boards = [boardAtB];
    await openAgain();
    expect(found()).toMatchObject({ outcome: 'switch' });
  });

  it('stays closed to a scan that starts before the sign-out has finished', async () => {
    await open();
    await wait(SCAN_MS);
    act(() => clearArrival());
    await openAgain();
    expect(scans()).toBe(2);
    expect(found()).toBeNull();
    expect(getArrivalVisit('me')).toBeNull();
  });

  it('shows the next account nothing of the last one, and looks again for it', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    expect(found()).not.toBeNull();
    expect(getArrival('somebody-else')).toBeNull();
    world.lookup.boards = undefined;
    await change({ viewerUserId: 'somebody-else' });
    expect(found()).toBeNull();
    expect(getArrival('somebody-else')).toBeNull();
    expect(getArrivalVisit('somebody-else')).toBeNull();
  });

  /** As AuthProvider does it: the credential first, then what this phone remembers, then the screen. */
  async function signOut() {
    act(() => {
      invalidateCredentialSnapshots();
      clearArrival();
    });
    await change({ isAuthenticated: false, viewerUserId: null });
  }
  async function signInAsSomebodyElse() {
    act(() => invalidateCredentialSnapshots());
    await change({ isAuthenticated: true, viewerUserId: 'somebody-else' });
    await wait(100);
  }

  it.each([
    ['had ended', SCAN_MS],
    ['was still running, which ends it late', MIN_TRUSTED_LISTEN_MS + 1_000],
  ])('hands the next account nothing of a scan that %s', async (_name, listenedMs) => {
    await open();
    hear('222');
    await wait(listenedMs);
    await signOut();
    await signInAsSomebodyElse();
    expect(getArrival('somebody-else')).toBeNull();
    // The radio is the same one, so its cooldown still runs. Then the app listens for them.
    expect(scans()).toBe(1);
    await wait(BOARD_SCAN_COOLDOWN_MS + 100);
    expect(scans()).toBe(2);
    hear('222');
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(getArrival('somebody-else')).toMatchObject({ outcome: 'switch', settled: true });
  });

  it('hands them nothing either when the scan ends only after they signed in', async () => {
    await open();
    hear('222');
    await wait(MIN_TRUSTED_LISTEN_MS + 1_000);
    act(() => {
      invalidateCredentialSnapshots();
      clearArrival();
    });
    // The runtime is still up for the account that left.
    expect(radio.stopDeviceScan).not.toHaveBeenCalled();
    await signInAsSomebodyElse();
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    expect(reusableAppOpenScan(Date.now())).toBeNull();
    expect(getArrival('somebody-else')).toBeNull();
    expect(scans()).toBe(1);
  });
});

describe('settled', () => {
  it('only after 5 seconds of listening', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).toMatchObject({ outcome: 'switch', settled: false });
    await wait(MIN_TRUSTED_LISTEN_MS - TO_FIRST_ANSWER_MS);
    expect(found()).toMatchObject({ outcome: 'switch', settled: true });
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ settled: true });
  });

  it('not while a box heard later is still looked up', async () => {
    await open();
    hear('222');
    await wait(6_000);
    expect(found()).toMatchObject({ outcome: 'switch', settled: true });
    world.lookup.boards = undefined;
    hear('333');
    await wait(0);
    expect(found()).toMatchObject({ outcome: 'switch', settled: false });
    await wait(SERIAL_SETTLE_MS);
    expect(found()).toMatchObject({ settled: false });
    await change({ lookup: { boards: [boardAtB, secondAtB], failed: false } });
    expect(found()).toMatchObject({ outcome: 'ask', settled: true });
  });

  it('never from a scan another one cut short', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    act(() => noteBleScanStarted(Symbol('rest-timer')));
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'switch', settled: false });
  });

  it('not without signal beside a box nobody knows', async () => {
    world.lookup = { boards: undefined, failed: true };
    world.myBoards = [mine, boardAtB];
    world.recognizedDevices = [
      { deviceId: normalizeBoardDeviceId('box-222'), boardUuid: 'b1', boardType: 'kilter', savedAt: 1 },
    ];
    await open();
    hear('222');
    hear('333');
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'known_box', settled: false });
  });

  describe('with more boxes in range than one lookup asks about', () => {
    const LEFT_OUT = '900';
    async function hearTooMany() {
      await open();
      hear('222');
      for (let serial = 401; serial < 401 + ARRIVAL_MAX_SERIALS - 1; serial += 1) {
        hear(String(serial));
      }
      hear(LEFT_OUT);
      await wait(SCAN_MS);
      expect(world.lookups.at(-1)?.serials).toHaveLength(ARRIVAL_MAX_SERIALS);
      expect(world.lookups.at(-1)?.serials).not.toContain(LEFT_OUT);
    }

    it('not while nobody knows the one left out', async () => {
      await hearTooMany();
      expect(found()).toMatchObject({ outcome: 'switch', settled: false });
    });

    it('once this phone knows the one left out, which then counts as heard', async () => {
      world.myBoards = [mine, secondAtB];
      world.recognizedDevices = [
        { deviceId: normalizeBoardDeviceId(`box-${LEFT_OUT}`), boardUuid: 'b2', boardType: 'kilter', savedAt: 1 },
      ];
      await hearTooMany();
      expect(found()).toMatchObject({ outcome: 'ask', boards: [boardAtB, secondAtB], settled: true });
    });
  });

  it('not on the next opening until its own scan has listened', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    await goTo('background');
    await wait(60_000);
    await goTo('active');
    expect(found()).toMatchObject({ outcome: 'switch', settled: false });
    await wait(100);
    hear('222');
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(found()).toMatchObject({ outcome: 'switch', settled: true });
  });
});
