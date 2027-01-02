// @vitest-environment jsdom
// Boards with no serial: a position, the gyms around it, and what comes of both.
import { act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  boardAtB,
  change,
  found,
  goTo,
  hear,
  hearBox,
  mine,
  open,
  SCAN_MS,
  setUpArrivalRuntimeWorld,
  TO_FIRST_ANSWER_MS,
  wait,
} from './arrival-runtime-driver';
import { clearArrival, dismissArrival, getArrivalVisit } from '../arrival-store';
import { MIN_TRUSTED_LISTEN_MS } from '../../ble/recent-board-scan';
import { normalizeBoardDeviceId } from '../../ble/recognized-board-devices-store';
import type { UserBoard } from '@boardsesh/shared-schema';
import { location, server, track, world } from './arrival-runtime-harness';
import { GYM_A, GYM_B, NO_GYM, testBoard } from './arrival-test-boards';

setUpArrivalRuntimeWorld();

const moonAtB = testBoard('moon-b', GYM_B, { boardType: 'moonboard' });
const secondMoonAtB = testBoard('moon-b2', GYM_B, { boardType: 'moonboard' });
const AT_B = { latitude: 51.51362, longitude: -0.10012 };
const MOONBOARD_BOX = 'MoonBoard A';

const positionAt = (coords: typeof AT_B, accuracy: number | null = 20) => ({
  coords: { ...coords, accuracy },
  timestamp: Date.now(),
});

function allowLocation(coords = AT_B, accuracy: number | null = 20) {
  location.getForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  location.getCurrentPositionAsync.mockImplementation(async () => positionAt(coords, accuracy));
}

/** The gyms the server knows, by what the search finds and what a gym lists itself. */
function serverKnows(searched: UserBoard[], listed: UserBoard[] = searched) {
  server.searchBoards.mockResolvedValue({ boards: searched, hasMore: false });
  server.gymBoards.mockImplementation(async (gymUuid) => listed.filter((board) => board.gymUuid === gymUuid));
}

const settle = () => wait(MIN_TRUSTED_LISTEN_MS);

describe('a box with no serial', () => {
  it('switches to the gym’s only board of its type, once settled', async () => {
    allowLocation();
    serverKnows([moonAtB, boardAtB]);
    await open();
    hearBox(MOONBOARD_BOX);
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).toMatchObject({ outcome: 'switch', board: moonAtB, evidence: 'box_and_gps', settled: false });
    await settle();
    expect(found()).toMatchObject({ outcome: 'switch', settled: true });
    expect(server.searchBoards).toHaveBeenCalledOnce();
  });

  it('does the same for a box that says only its make', async () => {
    allowLocation();
    serverKnows([moonAtB, boardAtB]);
    await open();
    hearBox('Kilter Board');
    await settle();
    expect(found()).toMatchObject({ outcome: 'switch', board: boardAtB, evidence: 'box_and_gps' });
  });

  it('asks between two of its type', async () => {
    allowLocation();
    serverKnows([moonAtB, secondMoonAtB]);
    await open();
    hearBox(MOONBOARD_BOX);
    await settle();
    expect(found()).toMatchObject({ outcome: 'ask', boards: [moonAtB, secondMoonAtB] });
  });

  it('asks when the gym lists a second one the search leaves out', async () => {
    allowLocation();
    serverKnows([moonAtB], [moonAtB, secondMoonAtB]);
    await open();
    hearBox(MOONBOARD_BOX);
    await settle();
    expect(found()).toMatchObject({ outcome: 'ask' });
  });

  it('asks when the climber has a private one of their own there', async () => {
    allowLocation();
    serverKnows([moonAtB]);
    world.myBoards = [mine, { ...secondMoonAtB, isPublic: false }];
    await open();
    hearBox(MOONBOARD_BOX);
    await settle();
    expect(found()).toMatchObject({ outcome: 'ask' });
  });

  it('shows the card only when the gym’s own list can’t be read', async () => {
    allowLocation();
    serverKnows([moonAtB]);
    server.gymBoards.mockRejectedValue(new Error('503'));
    await open();
    hearBox(MOONBOARD_BOX);
    await settle();
    expect(found()).toMatchObject({ outcome: 'card', boards: [moonAtB] });
  });

  it('shows the card only beside the climber’s own home wall of that type', async () => {
    allowLocation();
    serverKnows([moonAtB]);
    world.myBoards = [mine, testBoard('home', { ...NO_GYM, ...AT_B }, { boardType: 'moonboard' })];
    await open();
    hearBox(MOONBOARD_BOX);
    await settle();
    expect(found()).toMatchObject({ outcome: 'card' });
  });

  it('finds nothing where only a home wall is', async () => {
    allowLocation();
    serverKnows([testBoard('home', { ...NO_GYM, ...AT_B }, { boardType: 'moonboard' })]);
    await open();
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    expect(getArrivalVisit('me')).toBeNull();
  });

  it('says nothing at the climber’s own gym', async () => {
    const myMoon = testBoard('moon-a', GYM_A, { boardType: 'moonboard' });
    allowLocation({ latitude: 51.5001, longitude: -0.1 });
    serverKnows([myMoon]);
    world.activeBoard = myMoon;
    world.myBoards = [myMoon];
    await open();
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    expect(getArrivalVisit('me')).toMatchObject({ place: { gymUuid: 'gym-a' } });
  });

  it('needs no position for a box this phone has used', async () => {
    allowLocation();
    world.myBoards = [mine, moonAtB];
    world.recognizedDevices = [
      { deviceId: normalizeBoardDeviceId('moon-box'), boardUuid: 'moon-b', boardType: 'moonboard', savedAt: 1 },
    ];
    await open();
    hearBox(MOONBOARD_BOX, 'moon-box');
    await settle();
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'known_box' });
    expect(location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('needs none when the climber’s own board answers first', async () => {
    allowLocation();
    await open();
    hearBox(MOONBOARD_BOX);
    hear('111');
    await wait(SCAN_MS);
    expect(location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(server.searchBoards).not.toHaveBeenCalled();
  });
});

describe('a position that says nothing', () => {
  async function expectNothingSent() {
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    expect(server.searchBoards).not.toHaveBeenCalled();
    expect(found()).toBeNull();
  }

  it.each([
    ['never asked', async () => ({ status: 'undetermined', canAskAgain: true })],
    ['refused once (Android)', async () => ({ status: 'denied', canAskAgain: true })],
    ['refused for good', async () => ({ status: 'denied', canAskAgain: false })],
    [
      'not readable',
      async () => {
        throw new Error('no location module');
      },
    ],
  ])('never asks for the permission when it was %s', async (_name, answer) => {
    location.getForegroundPermissionsAsync.mockImplementation(answer);
    await open();
    await expectNothingSent();
    expect(location.getForegroundPermissionsAsync).toHaveBeenCalled();
    expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('keeps Android’s own location dialog away, which needs no permission to show', async () => {
    allowLocation();
    await open();
    hearBox(MOONBOARD_BOX);
    await settle();
    expect(location.getCurrentPositionAsync).toHaveBeenCalledExactlyOnceWith({
      accuracy: 3,
      mayShowUserSettingsDialog: false,
    });
  });

  it.each([
    ['worse than 100 m', () => allowLocation(AT_B, 101)],
    ['with no accuracy', () => allowLocation(AT_B, null)],
    [
      'that failed',
      () => {
        allowLocation();
        location.getCurrentPositionAsync.mockRejectedValue(new Error('location is off'));
      },
    ],
    [
      'from before the trip',
      () => {
        allowLocation();
        location.getCurrentPositionAsync.mockImplementation(async () => ({
          ...positionAt(AT_B),
          timestamp: Date.now() - 15 * 60_000,
        }));
      },
    ],
  ])('sends nothing for one %s', async (_name, arrange) => {
    arrange();
    serverKnows([moonAtB]);
    await open();
    await expectNothingSent();
  });

  it('finds nothing when the search fails, and asks again on the next opening', async () => {
    allowLocation();
    serverKnows([moonAtB]);
    server.searchBoards.mockRejectedValueOnce(new Error('offline'));
    await open();
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    await goTo('background');
    await wait(60_000);
    await goTo('active');
    await wait(100);
    hearBox(MOONBOARD_BOX);
    await settle();
    expect(found()).toMatchObject({ outcome: 'switch' });
  });
});

describe('a slow position', () => {
  function slowPosition() {
    allowLocation();
    let arrive: () => void = () => {};
    location.getCurrentPositionAsync.mockImplementation(
      () => new Promise((resolve) => (arrive = () => resolve(positionAt(AT_B)))),
    );
    return async () => {
      arrive();
      await wait(0);
    };
  }

  it('holds up nothing a serial found', async () => {
    const arrive = slowPosition();
    serverKnows([boardAtB, moonAtB]);
    await open();
    hearBox(MOONBOARD_BOX);
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).toMatchObject({ outcome: 'switch', board: boardAtB, evidence: 'serial', settled: false });
    await settle();
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
    // Two boards fit once it is known which gym the other box is at.
    await arrive();
    expect(found()).toMatchObject({ outcome: 'ask', evidence: 'serial', settled: true });
  });

  it('still answers after the scan has ended', async () => {
    const arrive = slowPosition();
    serverKnows([moonAtB]);
    await open();
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    await arrive();
    expect(found()).toMatchObject({ outcome: 'switch', settled: true });
  });

  it.each([
    ['a session', { sessionId: 'crew' }],
    ['a connect', { connecting: true }],
    ['a kill switch', { flags: { 'gym-arrival-kill': true } }],
  ])('is dropped when %s starts meanwhile', async (_name, next) => {
    const arrive = slowPosition();
    serverKnows([moonAtB]);
    await open();
    hearBox(MOONBOARD_BOX);
    await settle();
    await change(next);
    await arrive();
    await wait(SCAN_MS);
    expect(server.searchBoards).not.toHaveBeenCalled();
    expect(found()).toBeNull();
  });

  it('is read again after a connect that came to nothing', async () => {
    const arrive = slowPosition();
    serverKnows([moonAtB]);
    await open();
    hearBox(MOONBOARD_BOX);
    await settle();
    await change({ connecting: true });
    await change({ connecting: false });
    await arrive();
    expect(found()).toMatchObject({ outcome: 'switch' });
  });
});

describe('the server answering late', () => {
  it.each([
    ['a session', { sessionId: 'crew' }],
    ['a connect', { connected: true }],
  ])('finds nothing once %s has started', async (_name, next) => {
    allowLocation();
    serverKnows([moonAtB]);
    let answer: () => void = () => {};
    server.searchBoards.mockReturnValue(
      new Promise((resolve) => (answer = () => resolve({ boards: [moonAtB], hasMore: false }))),
    );
    await open();
    hearBox(MOONBOARD_BOX);
    await settle();
    await change(next);
    answer();
    await wait(0);
    expect(server.gymBoards).not.toHaveBeenCalled();
    expect(found()).toBeNull();
  });

  it('writes nothing for an account that has signed out', async () => {
    allowLocation();
    serverKnows([moonAtB]);
    let answer: () => void = () => {};
    server.searchBoards.mockReturnValue(
      new Promise((resolve) => (answer = () => resolve({ boards: [moonAtB], hasMore: false }))),
    );
    await open();
    hearBox(MOONBOARD_BOX);
    await settle();
    act(() => clearArrival());
    answer();
    await wait(0);
    expect(found()).toBeNull();
    expect(getArrivalVisit('me')).toBeNull();
  });
});

describe('a position with no box heard', () => {
  /** To the end of a scan, and through the reads that follow it one after another. */
  async function listenThrough() {
    await wait(SCAN_MS + 1_000);
    await wait(0);
    await wait(0);
  }

  async function openAgain(awayMs = 60_000) {
    await goTo('background');
    await wait(awayMs);
    await goTo('active');
    await wait(100);
    await listenThrough();
  }

  it('shows the card after a whole scan, and never more', async () => {
    allowLocation();
    serverKnows([moonAtB]);
    await open();
    await wait(MIN_TRUSTED_LISTEN_MS + TO_FIRST_ANSWER_MS);
    expect(location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'card', evidence: 'gps', boards: [moonAtB] });
  });

  it('shows none between two gyms', async () => {
    allowLocation();
    serverKnows([moonAtB, testBoard('c1', { ...GYM_B, gymUuid: 'gym-c', gymName: 'Charlie' })]);
    await open();
    await listenThrough();
    expect(server.searchBoards).toHaveBeenCalledOnce();
    expect(found()).toBeNull();
  });

  it('asks the server once a visit, and keeps the card up', async () => {
    allowLocation();
    serverKnows([moonAtB]);
    await open();
    await listenThrough();
    await openAgain();
    await openAgain();
    expect(location.getCurrentPositionAsync).toHaveBeenCalledTimes(3);
    expect(server.searchBoards).toHaveBeenCalledOnce();
    expect(found()).toMatchObject({ outcome: 'card', evidence: 'gps' });
  });

  it('asks once where no gym is either, and again after moving', async () => {
    allowLocation();
    await open();
    await listenThrough();
    await openAgain();
    expect(location.getCurrentPositionAsync).toHaveBeenCalledTimes(2);
    expect(server.searchBoards).toHaveBeenCalledOnce();
    allowLocation({ latitude: 51.52, longitude: -0.1 });
    await openAgain();
    expect(server.searchBoards).toHaveBeenCalledTimes(2);
  });

  it('asks nothing where a visit already runs, and carries it on past 4 hours', async () => {
    allowLocation();
    serverKnows([moonAtB, boardAtB]);
    await open();
    hear('222');
    await listenThrough();
    act(() => dismissArrival());
    for (let hour = 0; hour < 5; hour += 1) {
      await openAgain(60 * 60_000);
    }
    expect(location.getCurrentPositionAsync).toHaveBeenCalledTimes(5);
    expect(server.searchBoards).not.toHaveBeenCalled();
    expect(getArrivalVisit('me')).toMatchObject({ silencedBy: 'dismissed' });
    expect(found()).toBeNull();
  });

  it('needs no position when a serial named a board', async () => {
    allowLocation();
    await open();
    hear('222');
    await listenThrough();
    expect(location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe('privacy', () => {
  it('reports words only: no position, accuracy, gym, board or box', async () => {
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
    allowLocation(AT_B, 23);
    serverKnows([moonAtB]);
    await open();
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    // And a failure, which may be reported.
    await goTo('background');
    await wait(60_000);
    server.searchBoards.mockRejectedValue(new Error('500'));
    await goTo('active');
    await wait(100);
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);

    expect(track).toHaveBeenCalledWith('Gym Arrival Found', { evidence: 'box_and_gps', outcome: 'switch' });
    const said = JSON.stringify([track.mock.calls, ...logs.map((log) => log.mock.calls)]);
    for (const secret of ['51.5', '0.1001', 'accuracy', '"23"', 'gym-b', 'Bravo', 'moon-b', MOONBOARD_BOX]) {
      expect(said).not.toContain(secret);
    }
    logs.forEach((log) => log.mockRestore());
  });
});
