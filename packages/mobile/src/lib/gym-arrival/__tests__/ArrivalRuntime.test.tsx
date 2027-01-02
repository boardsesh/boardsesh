// @vitest-environment jsdom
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
import { reactNativePermissionHarness } from '../../ble/__tests__/react-native-permissions-test-harness';
import { placeOfBoard } from '../arrival-place';
import { dismissArrival, noteArrivalUndone, noteExplicitBoardPick } from '../arrival-store';
import { noteWledBleLinkOpened } from '../../spray/wled-ble-link';
import { claimBleScan, currentBleScanOwner, noteBleScanStarted } from '../../ble/ble-scan-slot';
import { BOARD_SCAN_COOLDOWN_MS, notePickerScanEnded, reusableAppOpenScan } from '../../ble/recent-board-scan';
import { normalizeBoardDeviceId } from '../../ble/recognized-board-devices-store';
import { radio, track, world } from './arrival-runtime-harness';

setUpArrivalRuntimeWorld();
describe('on app open', () => {
  it('finds the climber at another gym within 3 seconds, and says so once', async () => {
    await open();
    hear('222');
    expect(found()).toBeNull();
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).toMatchObject({ outcome: 'switch', board: boardAtB, evidence: 'serial' });
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'switch' });
    expect(track.mock.calls.filter(([name]) => name === 'Gym Arrival Found')).toHaveLength(1);
    expect(scans()).toBe(1);
  });

  it('asks about a burst of boxes once, and never for request cards', async () => {
    world.lookup.boards = [boardAtB, secondAtB];
    await open();
    hear('222');
    await wait(300);
    hear('333');
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).toMatchObject({ outcome: 'ask' });
    expect(world.lookups.map(({ serials }) => serials)).toEqual([['222', '333']]);
    expect(world.lookups.every(({ options }) => options === undefined)).toBe(true);
  });

  it('stops at once, with no lookup, when it hears the climber’s own board', async () => {
    await open();
    hear('111');
    await wait(0);
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    expect(currentBleScanOwner()).toBeNull();
    expect(world.lookups).toEqual([]);
    expect(found()).toBeNull();
  });

  it('names a box this phone has used without signal, and nothing else', async () => {
    world.lookup = { boards: undefined, failed: true };
    await open();
    hear('222');
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    await change({
      myBoards: [mine, boardAtB],
      recognizedDevices: [
        { deviceId: normalizeBoardDeviceId('box-222'), boardUuid: 'b1', boardType: 'kilter', savedAt: 1 },
      ],
    });
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'known_box' });
  });

  it('works it out again when the active board arrives late', async () => {
    world.activeBoard = undefined;
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).toBeNull();
    await change({ activeBoard: mine });
    expect(found()).toMatchObject({ outcome: 'switch' });
  });
});

describe('when it does not scan', () => {
  it.each([
    ['signed out', { isAuthenticated: false }],
    ['before launch is ready', { launchReady: false }],
    ['before flags resolve', { flagsResolved: false }],
    ['with gym-arrival-kill on', { flags: { 'gym-arrival-kill': true } }],
    ['with picker-auto-scan-kill on', { flags: { 'picker-auto-scan-kill': true } }],
    ['in a session', { sessionId: 'session' }],
    ['with a stored session not checked yet, or unreachable offline', { sessionAuthorityReady: false }],
    ['connected', { connected: true }],
    ['while who it is isn’t known', { viewerUserId: null }],
    ['connecting', { connecting: true }],
    ['holding a spray wall’s WLED lights', { virtualWallHeld: true }],
    ['connecting to a Quantum', { quantumStatus: 'connecting' }],
  ] as const)('%s', async (_name, overrides) => {
    Object.assign(world, overrides);
    await open();
    await wait(60_000);
    expect(scans()).toBe(0);
    expect(radio.state).not.toHaveBeenCalled();
  });

  it('without the permission, whatever happens on screen', async () => {
    reactNativePermissionHarness.permissionsAndroid.check.mockResolvedValue(false);
    await open();
    await goTo('inactive');
    await goTo('active');
    await wait(60_000);
    expect(scans()).toBe(0);
    expect(track).not.toHaveBeenCalled();
  });
});

describe('session restore at launch', () => {
  it('waits for it, then scans when there was none', async () => {
    world.sessionAuthorityReady = false;
    await open();
    await wait(5_000);
    expect(scans()).toBe(0);
    await change({ sessionAuthorityReady: true });
    await wait(100);
    expect(scans()).toBe(1);
  });

  it('never scans when the session comes back', async () => {
    world.sessionAuthorityReady = false;
    await open();
    await change({ sessionId: 'restored', sessionAuthorityReady: true });
    await wait(60_000);
    expect(scans()).toBe(0);
  });
});

describe('giving way', () => {
  it('ends the scan and takes the finding down when the climber connects', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    await change({ connecting: true });
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    expect(found()).toBeNull();
    await change({ connecting: false, connected: true });
    // Letting the board go again brings nothing back.
    await change({ connected: false });
    await wait(60_000);
    expect(found()).toBeNull();
    expect(scans()).toBe(1);
  });

  it('does the same for a spray wall’s WLED lights, held or linked over Bluetooth', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    let closeLink = () => {};
    act(() => {
      closeLink = noteWledBleLinkOpened();
    });
    await wait(0);
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    expect(found()).toBeNull();
    act(() => closeLink());
    await wait(60_000);
    expect(found()).toBeNull();
    expect(scans()).toBe(1);
  });

  it('brings the finding back when the connect fails', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    await change({ connecting: true });
    await change({ connecting: false });
    expect(found()).toMatchObject({ outcome: 'switch' });
    expect(scans()).toBe(1);
  });

  it('hands a connect’s own scan the radio and never stops it', async () => {
    await open();
    hear('222');
    const connect = Symbol('android-connect');
    act(() => noteBleScanStarted(connect));
    await wait(0);
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    await wait(SCAN_MS);
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    expect(currentBleScanOwner()).toBe(connect);
  });

  it('leaves a session started mid-scan alone', async () => {
    await open();
    hear('222');
    await change({ sessionId: 'session' });
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
  });

  it('does not start while the rest timer has the radio', async () => {
    claimBleScan(Symbol('rest-timer'));
    await open();
    await wait(60_000);
    expect(scans()).toBe(0);
  });
});

describe('leaving and coming back', () => {
  it('ends the scan in the background, not for Control Center', async () => {
    await open();
    await goTo('inactive');
    expect(radio.stopDeviceScan).not.toHaveBeenCalled();
    await goTo('background');
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
  });

  it('does not start one that the background overtook', async () => {
    let powerOn: (state: string) => void = () => {};
    radio.state.mockReturnValue(new Promise((resolve) => (powerOn = resolve)));
    await open();
    await goTo('background');
    await act(async () => powerOn('PoweredOn'));
    expect(scans()).toBe(0);
  });

  it('scans again on return, once the shared 30 seconds are over', async () => {
    await open();
    await wait(1_000);
    await goTo('background');
    await wait(10_000);
    await goTo('active');
    await wait(BOARD_SCAN_COOLDOWN_MS - 10_000 - 1);
    expect(scans()).toBe(1);
    await wait(100);
    expect(scans()).toBe(2);
  });

  it('waits out the picker’s scan too', async () => {
    notePickerScanEnded(Date.now());
    await open();
    await wait(BOARD_SCAN_COOLDOWN_MS - 200);
    expect(scans()).toBe(0);
    await wait(200);
    expect(scans()).toBe(1);
  });

  it('reads a fresh scan again after a quick hop instead of scanning', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    await goTo('background');
    await wait(5_000);
    await goTo('active');
    await wait(60_000);
    expect(scans()).toBe(1);
    expect(found()).toMatchObject({ outcome: 'switch' });
  });

  it('never brings back what an earlier opening heard', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    await goTo('background');
    await wait(60 * 60_000);
    world.lookup.boards = [];
    await goTo('active');
    expect(found()).toBeNull();
    await wait(100);
    expect(scans()).toBe(2);
    await wait(SCAN_MS);
    expect(found()).toBeNull();
  });

  it('takes the finding down when the next proper scan hears nothing', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    await goTo('background');
    await wait(60_000);
    await goTo('active');
    expect(found()).not.toBeNull();
    await wait(100);
    await wait(SCAN_MS);
    expect(scans()).toBe(2);
    expect(found()).toBeNull();
  });
});

describe('what the climber says', () => {
  it('stays quiet after a ✕, also on the next opening', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    act(() => dismissArrival());
    await goTo('background');
    await wait(60_000);
    await goTo('active');
    await wait(100);
    hear('222');
    await wait(SCAN_MS);
    expect(scans()).toBe(2);
    expect(found()).toBeNull();
  });

  it('never offers a switch undone once again, on any later visit', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    act(() => noteArrivalUndone({ userId: 'me', place: placeOfBoard(boardAtB), board: boardAtB }));
    await goTo('background');
    await wait(24 * 60 * 60_000);
    await goTo('active');
    await wait(100);
    hear('222');
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'card', boards: [boardAtB] });
  });

  it('leaves a board picked before the answer alone', async () => {
    await open();
    hear('222');
    act(() => noteExplicitBoardPick(mine));
    await wait(SCAN_MS);
    expect(found()).toBeNull();
  });
});

describe('for the board picker', () => {
  it('leaves what a full scan heard', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    expect(reusableAppOpenScan(Date.now())?.devices).toHaveLength(1);
  });
});
