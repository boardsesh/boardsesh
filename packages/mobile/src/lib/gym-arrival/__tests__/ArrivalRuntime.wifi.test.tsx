// @vitest-environment jsdom
// The gym's guest Wi-Fi: what is read and asked, what waits for it, and what comes of it.
import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import {
  boardAtB,
  found,
  goTo,
  hear,
  hearBox,
  mine,
  open,
  queryClient,
  SCAN_MS,
  secondAtB,
  setUpArrivalRuntimeWorld,
  TO_FIRST_ANSWER_MS,
  wait,
} from './arrival-runtime-driver';
import { MIN_TRUSTED_LISTEN_MS } from '../../ble/recent-board-scan';
import { normalizeBoardDeviceId } from '../../ble/recognized-board-devices-store';
import { gymBoardsQueryKey } from '../../graphql/query-keys';
import { getCredentialGeneration, invalidateCredentialSnapshots } from '../../privacy/privacy-cache';
import { getArrivalVisit, isShownToBeAt } from '../arrival-store';
import { forgetGymWifi, matchCurrentWifi, rememberGymWifi } from '../gym-wifi-memory';
import { FIRST_ANSWER_HOLD_MS } from '../use-arrival-scan';
import { WIFI_ANSWER_TIMEOUT_MS } from '../use-arrival-wifi';
import { location, radio, server, track, wifiNetwork, world } from './arrival-runtime-harness';
import { GYM_A, GYM_B, NO_GYM, testBoard } from './arrival-test-boards';

setUpArrivalRuntimeWorld();

const AP_AT_B = '0a:1b:2c:3d:4e:10';
const AP_ELSEWHERE = '0a:1b:2c:3d:4e:20';
const MOONBOARD_BOX = 'MoonBoard A';

/** As the gym's own list gives it: without a position. */
const listed = (uuid: string, overrides: Partial<UserBoard> = {}) =>
  testBoard(uuid, { ...GYM_B, latitude: null, longitude: null }, overrides);
const moonListed = listed('moon-b', { boardType: 'moonboard' });

function serverKnows(gym: typeof GYM_A, boards: UserBoard[]) {
  server.gym.mockResolvedValue({ name: gym.gymName, latitude: gym.latitude, longitude: gym.longitude });
  server.gymBoards.mockResolvedValue(boards);
}

/** Joined at a gym before, and on it now: on the access point of then, unless the test says another. */
function onGymWifi({ gymUuid = 'gym-b', userId = 'me', accessPoint = AP_AT_B as string | null } = {}) {
  rememberGymWifi({ userId, ssid: 'Gym Guest', gymUuid, accessPoint: AP_AT_B }, getCredentialGeneration());
  wifiNetwork.name = 'Gym Guest';
  wifiNetwork.accessPoint = accessPoint;
}

function allowLocation(latitude: number) {
  location.getForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  location.getCurrentPositionAsync.mockImplementation(async () => ({
    coords: { latitude, longitude: -0.10012, accuracy: 20 },
    timestamp: Date.now(),
  }));
}

describe('on an access point seen at the gym', () => {
  it('finds the gym with no box heard: a card first, a switch once the scan has listened', async () => {
    onGymWifi();
    serverKnows(GYM_B, [listed('b1')]);
    await open();
    await wait(FIRST_ANSWER_HOLD_MS);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'wifi', settled: false });
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(found()).toMatchObject({
      outcome: 'switch',
      settled: true,
      // The gym's own position, so that the next gym can be told apart from it.
      board: { uuid: 'b1', latitude: GYM_B.latitude, longitude: GYM_B.longitude },
      place: { gymUuid: 'gym-b' },
    });
    expect(wifiNetwork.read).toHaveBeenCalledExactlyOnceWith(['Gym Guest']);
    expect(server.gym).toHaveBeenCalledExactlyOnceWith('gym-b');
    expect(server.gymBoards).toHaveBeenCalledExactlyOnceWith('gym-b');
    expect(JSON.stringify(track.mock.calls)).not.toMatch(/Gym Guest|gym-b|Bravo|0a:1b/);
  });

  it('asks between the gym’s boards, the climber’s own private one among them', async () => {
    onGymWifi();
    world.myBoards = [mine, secondAtB];
    serverKnows(GYM_B, [listed('b1')]);
    await open();
    await wait(FIRST_ANSWER_HOLD_MS);
    expect(found()).toMatchObject({ outcome: 'ask', boards: [{ uuid: 'b1' }, { uuid: 'b2' }] });
  });

  it('reads no position, neither for a box the gym may have nor for a scan that named nothing', async () => {
    allowLocation(GYM_B.latitude);
    onGymWifi();
    serverKnows(GYM_B, [listed('b1'), moonListed]);
    await open();
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'switch', board: { uuid: 'moon-b' }, settled: true });
    expect(location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('shows the card only when the box may be one of the climber’s own, with no place', async () => {
    onGymWifi();
    world.myBoards = [mine, testBoard('home-moon', NO_GYM, { boardType: 'moonboard' })];
    serverKnows(GYM_B, [listed('b1'), moonListed]);
    await open();
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'card', boards: [{ uuid: 'moon-b' }] });
  });

  it('is nothing when a position read for another box says the climber is elsewhere', async () => {
    allowLocation(GYM_A.latitude + 0.05);
    onGymWifi();
    serverKnows(GYM_B, [listed('b1')]);
    await open();
    await wait(FIRST_ANSWER_HOLD_MS);
    expect(found()).toMatchObject({ outcome: 'switch' });
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    expect(found()).toBeNull();
  });

  it('stays quiet at the active board’s own gym, and keeps the visit', async () => {
    onGymWifi({ gymUuid: 'gym-a' });
    serverKnows(GYM_A, [mine]);
    await open();
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    expect(getArrivalVisit('me')).toMatchObject({ place: { gymUuid: 'gym-a' } });
  });

  it('gives way to the climber’s own board', async () => {
    onGymWifi();
    serverKnows(GYM_B, [listed('b1')]);
    await open();
    hear('111');
    await wait(SCAN_MS);
    expect(found()).toBeNull();
  });

  it('reads the network again on the next opening', async () => {
    onGymWifi();
    serverKnows(GYM_B, [listed('b1')]);
    await open();
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'switch' });
    await goTo('background');
    wifiNetwork.name = null;
    await wait(60_000);
    await goTo('active');
    await wait(100);
    await wait(SCAN_MS);
    expect(wifiNetwork.read).toHaveBeenCalledTimes(2);
    expect(found()).toBeNull();
  });
});

describe('on the same name, at an access point nobody has seen', () => {
  it.each([AP_ELSEWHERE, null])('shows the card only (%s)', async (accessPoint) => {
    onGymWifi({ accessPoint });
    serverKnows(GYM_B, [listed('b1')]);
    await open();
    await wait(FIRST_ANSWER_HOLD_MS);
    expect(found()).toMatchObject({ outcome: 'card', evidence: 'wifi', place: { gymUuid: 'gym-b' } });
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'card', settled: true });
  });

  it('is nothing when the position, read because nothing was named, is elsewhere', async () => {
    allowLocation(GYM_A.latitude + 0.05);
    onGymWifi({ accessPoint: AP_ELSEWHERE });
    serverKnows(GYM_B, [listed('b1')]);
    await open();
    await wait(SCAN_MS);
    await wait(0);
    expect(location.getCurrentPositionAsync).toHaveBeenCalledOnce();
    expect(found()).toBeNull();
  });

  it('learns the access point once a board there says its serial', async () => {
    onGymWifi({ accessPoint: AP_ELSEWHERE });
    serverKnows(GYM_B, [listed('b1')]);
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ isKnownAccessPoint: false });
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-b', isKnownAccessPoint: true });
  });

  it('learns nothing from a serial at another gym', async () => {
    onGymWifi({ gymUuid: 'gym-c', accessPoint: AP_ELSEWHERE });
    serverKnows({ ...GYM_B, gymUuid: 'gym-c' }, [listed('c1')]);
    await open();
    hear('222');
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ evidence: 'serial' });
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ isKnownAccessPoint: false });
  });

  it('learns which of a chain’s two gyms it is, which the name can’t say', async () => {
    rememberGymWifi(
      { userId: 'me', ssid: 'Gym Guest', gymUuid: 'gym-c', accessPoint: null },
      getCredentialGeneration(),
    );
    onGymWifi({ accessPoint: AP_ELSEWHERE });
    await open();
    hear('222');
    await wait(SCAN_MS);
    expect(server.gym).not.toHaveBeenCalled();
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-b', isKnownAccessPoint: true });
  });
});

describe('an access point kept under the wrong gym', () => {
  const GYM_C = { gymUuid: 'gym-c', gymName: 'Charlie', latitude: 51.53, longitude: -0.1 };
  const atGymB = async () => {
    onGymWifi({ gymUuid: 'gym-c' });
    serverKnows(GYM_C, [testBoard('c1', GYM_C)]);
    await open();
    hear('222');
  };

  it('makes a serial’s finding a card, and is dropped once the scan has settled', async () => {
    await atGymB();
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'card', evidence: 'serial', settled: true });
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-c', isKnownAccessPoint: false });
    await goTo('background');
    await wait(60_000);
    await goTo('active');
    await wait(100);
    hear('222');
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
  });

  it.each([
    ['is a duplicate listing of the serial’s', () => serverKnows({ ...GYM_B, gymUuid: 'gym-c' }, [listed('c1')])],
    ['can’t be read', () => server.gym.mockRejectedValue(new Error('503'))],
  ])('stays when its gym %s', async (_name, arrange) => {
    onGymWifi({ gymUuid: 'gym-c' });
    arrange();
    await open();
    hear('222');
    await wait(SCAN_MS);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-c', isKnownAccessPoint: true });
  });

  it('stays when a board of a third gym is heard too', async () => {
    world.lookup = { boards: [boardAtB, testBoard('a9', GYM_A, { serialNumber: '444' })], failed: false };
    await atGymB();
    hear('444');
    await wait(SCAN_MS);
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-c', isKnownAccessPoint: true });
  });

  it('stays when a position contradicts the serial', async () => {
    allowLocation(GYM_C.latitude);
    await atGymB();
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    expect(location.getCurrentPositionAsync).toHaveBeenCalled();
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-c', isKnownAccessPoint: true });
  });
});

describe('with the climber’s own board heard', () => {
  const GYM_C = { gymUuid: 'gym-c', gymName: 'Charlie', latitude: 51.53, longitude: -0.1 };

  it('learns an access point nobody has seen, though the scan ended first and the answer came after', async () => {
    onGymWifi({ gymUuid: 'gym-a', accessPoint: AP_ELSEWHERE });
    serverKnows(GYM_A, [mine]);
    let answer: () => void = () => {};
    server.gymBoards.mockReturnValue(new Promise((resolve) => (answer = () => resolve([mine]))));
    await open();
    hear('111');
    await wait(0);
    expect(radio.stopDeviceScan).toHaveBeenCalled();
    expect(getArrivalVisit('me')).toMatchObject({ place: { gymUuid: 'gym-a' } });
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ isKnownAccessPoint: false });
    answer();
    await wait(0);
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-a', isKnownAccessPoint: true });
    expect(found()).toBeNull();
  });

  it('finds nothing by an access point seen at another gym, which is taken from there', async () => {
    onGymWifi({ gymUuid: 'gym-c' });
    serverKnows(GYM_C, [testBoard('c1', GYM_C)]);
    await open();
    hear('111');
    await wait(SCAN_MS);
    expect(server.gym).toHaveBeenCalledExactlyOnceWith('gym-c');
    expect(found()).toBeNull();
    expect(getArrivalVisit('me')).toMatchObject({ place: { gymUuid: 'gym-a' } });
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-c', isKnownAccessPoint: false });
  });

  it.each([
    [
      'its gym has no position to tell the two apart by',
      () => {
        world.activeBoard = { ...mine, latitude: null, longitude: null };
        world.myBoards = [];
      },
    ],
    [
      'another of their boards, somewhere else, is heard too',
      () => void (world.myBoards = [mine, testBoard('home', NO_GYM, { serialNumber: '111' })]),
    ],
    [
      'only its Bluetooth id is known',
      () => {
        world.activeBoard = { ...mine, serialNumber: null };
        world.myBoards = [world.activeBoard];
        world.recognizedDevices = [
          { deviceId: normalizeBoardDeviceId('box-111'), boardUuid: 'mine', boardType: 'kilter', savedAt: 1 },
        ];
      },
    ],
    [
      'the climber signs out meanwhile',
      () => {
        server.gymBoards.mockImplementation(async () => {
          invalidateCredentialSnapshots();
          return [];
        });
      },
    ],
  ])('moves nothing when %s', async (_name, arrange) => {
    onGymWifi({ gymUuid: 'gym-c' });
    serverKnows(GYM_C, [testBoard('c1', GYM_C)]);
    arrange();
    await open();
    hear('111');
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-c', isKnownAccessPoint: true });
  });
});

describe('what proves that the climber is at the gym, for a join', () => {
  it.each([AP_AT_B, AP_ELSEWHERE])('is not the Wi-Fi, though it starts a visit (%s)', async (accessPoint) => {
    onGymWifi({ accessPoint });
    serverKnows(GYM_B, [listed('b1')]);
    await open();
    await wait(SCAN_MS);
    expect(getArrivalVisit('me')).toMatchObject({ place: { gymUuid: 'gym-b' } });
    expect(isShownToBeAt('me', 'gym-b')).toBe(false);
  });

  it('is a board’s serial, once the scan has settled', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(getArrivalVisit('me')).toMatchObject({ place: { gymUuid: 'gym-b' } });
    expect(isShownToBeAt('me', 'gym-b')).toBe(false);
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(isShownToBeAt('me', 'gym-b')).toBe(true);
    expect(isShownToBeAt('me', 'gym-a')).toBe(false);
  });

  it('is the climber’s own board by its serial', async () => {
    await open();
    hear('111');
    await wait(SCAN_MS);
    expect(isShownToBeAt('me', 'gym-a')).toBe(true);
  });

  it('is not the climber’s own board by a box this phone remembers', async () => {
    world.activeBoard = { ...mine, serialNumber: null };
    world.recognizedDevices = [
      { deviceId: normalizeBoardDeviceId('box-999'), boardUuid: 'mine', boardType: 'kilter', savedAt: 1 },
    ];
    await open();
    hear('999');
    await wait(SCAN_MS);
    expect(getArrivalVisit('me')).toMatchObject({ place: { gymUuid: 'gym-a' } });
    expect(isShownToBeAt('me', 'gym-a')).toBe(false);
  });

  it('is a position at the gym', async () => {
    allowLocation(GYM_B.latitude);
    server.searchBoards.mockResolvedValue({ boards: [boardAtB], hasMore: false });
    await open();
    await wait(SCAN_MS);
    await wait(0);
    expect(found()).toMatchObject({ outcome: 'card', evidence: 'gps' });
    expect(isShownToBeAt('me', 'gym-b')).toBe(true);
  });
});

describe('what the server says of the gym', () => {
  it('holds back settling a serial’s finding while it is awaited, which it can still change', async () => {
    onGymWifi();
    serverKnows(GYM_B, [boardAtB, moonListed]);
    let answer: (boards: UserBoard[]) => void = () => {};
    server.gymBoards.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    hear('222');
    hearBox(MOONBOARD_BOX);
    await wait(MIN_TRUSTED_LISTEN_MS + 1_000);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: false });
    answer([boardAtB, moonListed]);
    await wait(0);
    expect(found()).toMatchObject({ outcome: 'ask', evidence: 'serial', settled: true });
  });

  it('holds it back for 8 seconds at most, and a later answer changes nothing', async () => {
    onGymWifi();
    serverKnows(GYM_B, []);
    let answer: (boards: UserBoard[]) => void = () => {};
    server.gymBoards.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    hear('222');
    await wait(WIFI_ANSWER_TIMEOUT_MS - 200);
    expect(found()).toMatchObject({ outcome: 'switch', settled: false });
    await wait(200);
    expect(found()).toMatchObject({ outcome: 'switch', settled: true });
    answer([boardAtB, listed('b9')]);
    await wait(0);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
  });

  it.each([
    ['the gym can’t be read', () => server.gym.mockRejectedValue(new Error('503'))],
    ['the gym is gone', () => server.gym.mockResolvedValue(null)],
    ['its boards can’t be read', () => server.gymBoards.mockRejectedValue(new Error('503'))],
    ['its boards never come', () => server.gymBoards.mockReturnValue(new Promise(() => {}))],
  ])('takes an earlier finding down when %s', async (_name, fail) => {
    onGymWifi();
    serverKnows(GYM_B, [listed('b1')]);
    await open();
    await wait(SCAN_MS);
    expect(found()).not.toBeNull();
    await goTo('background');
    // Long enough for both answers to be old, and the finding fresh enough to stand.
    await wait(4 * 60_000);
    queryClient.clear();
    fail();
    await goTo('active');
    expect(found()).not.toBeNull();
    await wait(100);
    await wait(SCAN_MS);
    expect(found()).toBeNull();
  });

  it('never goes by an old list from the cache', async () => {
    onGymWifi();
    serverKnows(GYM_B, [listed('b1'), listed('b9')]);
    queryClient.setQueryData(
      gymBoardsQueryKey('gym-b'),
      { gymBoards: [listed('b1')] },
      { updatedAt: Date.now() - 60 * 60_000 },
    );
    let answer: () => void = () => {};
    server.gymBoards.mockReturnValue(new Promise((resolve) => (answer = () => resolve([listed('b1'), listed('b9')]))));
    await open();
    await wait(FIRST_ANSWER_HOLD_MS + 1_000);
    expect(found()).toBeNull();
    answer();
    await wait(0);
    await wait(FIRST_ANSWER_HOLD_MS);
    expect(found()).toMatchObject({ outcome: 'ask' });
  });
});

describe('when it reads no network', () => {
  it.each([
    ['nothing was ever joined', () => {}],
    ['another account joined it', () => onGymWifi({ userId: 'somebody else' })],
    [
      'the climber signed out since',
      () => {
        onGymWifi();
        forgetGymWifi();
      },
    ],
    [
      'a session is running',
      () => {
        onGymWifi();
        world.sessionId = 'session';
      },
    ],
  ])('%s', async (_name, arrange) => {
    serverKnows(GYM_B, [listed('b1')]);
    arrange();
    await open();
    await wait(SCAN_MS);
    expect(wifiNetwork.read).not.toHaveBeenCalled();
    expect(server.gym).not.toHaveBeenCalled();
    expect(found()).toBeNull();
  });
});
