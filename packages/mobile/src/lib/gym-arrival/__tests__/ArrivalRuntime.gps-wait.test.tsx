// @vitest-environment jsdom
// What waits for a position, for how long, and what doesn't.
import { describe, expect, it } from 'vitest';
import {
  boardAtB,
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
import { MIN_TRUSTED_LISTEN_MS } from '../../ble/recent-board-scan';
import { POSITION_TIMEOUT_MS, SURROUNDINGS_TIMEOUT_MS } from '../use-arrival-gps';
import { location, server, world } from './arrival-runtime-harness';
import { GYM_B, NO_GYM, testBoard } from './arrival-test-boards';

setUpArrivalRuntimeWorld();

const moonAtB = testBoard('moon-b', GYM_B, { boardType: 'moonboard' });
const MOONBOARD_BOX = 'MoonBoard A';

const positionAtB = () => ({
  coords: { latitude: 51.51362, longitude: -0.10012, accuracy: 20 },
  timestamp: Date.now(),
});

/** Location allowed and both boards known. The position comes when the test says so. */
function slowPosition() {
  location.getForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  server.searchBoards.mockResolvedValue({ boards: [boardAtB, moonAtB], hasMore: false });
  server.gymBoards.mockResolvedValue([boardAtB, moonAtB]);
  const arrivals: (() => void)[] = [];
  location.getCurrentPositionAsync.mockImplementation(
    () => new Promise((resolve) => arrivals.push(() => resolve(positionAtB()))),
  );
  return async (read = 0) => {
    arrivals[read]?.();
    await wait(0);
  };
}

describe('a board heard by its serial', () => {
  it('is published at once, and settles only when the other box has its place', async () => {
    const arrive = slowPosition();
    await open();
    hearBox(MOONBOARD_BOX);
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).toMatchObject({ outcome: 'switch', board: boardAtB, evidence: 'serial', settled: false });
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: false });
    await arrive();
    expect(found()).toMatchObject({ outcome: 'ask', boards: [boardAtB, moonAtB], settled: true });
  });

  it('waits for nothing when every box says its serial', async () => {
    slowPosition();
    await open();
    hear('222');
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
    await wait(SCAN_MS);
    expect(location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('is unsettled again by a box with no serial heard after it', async () => {
    const arrive = slowPosition();
    await open();
    hear('222');
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(found()).toMatchObject({ settled: true });
    hearBox(MOONBOARD_BOX);
    await wait(100);
    expect(found()).toMatchObject({ outcome: 'switch', settled: false });
    await arrive();
    expect(found()).toMatchObject({ outcome: 'ask', settled: true });
  });

  it('settles by itself once location turns out not to be allowed', async () => {
    slowPosition();
    location.getForegroundPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: false });
    await open();
    hearBox(MOONBOARD_BOX);
    hear('222');
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
  });
});

describe('a position that never comes', () => {
  it('counts as none after 8 seconds too when the phone never says whether location is allowed', async () => {
    slowPosition();
    location.getForegroundPermissionsAsync.mockImplementation(() => new Promise(() => {}));
    await open();
    hearBox(MOONBOARD_BOX);
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    await wait(POSITION_TIMEOUT_MS - 1_000);
    expect(found()).toMatchObject({ settled: false });
    await wait(1_000);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
    expect(location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('counts as none after 8 seconds, and is ignored when it comes after all', async () => {
    const arrive = slowPosition();
    await open();
    hearBox(MOONBOARD_BOX);
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(location.getCurrentPositionAsync).toHaveBeenCalledOnce();
    await wait(POSITION_TIMEOUT_MS - 1_000);
    expect(found()).toMatchObject({ settled: false });
    await wait(1_000);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
    await arrive();
    await wait(SCAN_MS);
    expect(server.searchBoards).not.toHaveBeenCalled();
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
  });

  it('is read afresh by the next scan, and the one given up on still says nothing', async () => {
    const arrive = slowPosition();
    await open();
    hearBox(MOONBOARD_BOX);
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    await goTo('background');
    await wait(60_000);
    await goTo('active');
    await wait(100);
    hearBox(MOONBOARD_BOX);
    await wait(TO_FIRST_ANSWER_MS);
    expect(location.getCurrentPositionAsync).toHaveBeenCalledTimes(2);
    await arrive(0);
    expect(server.searchBoards).not.toHaveBeenCalled();
    await arrive(1);
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(server.searchBoards).toHaveBeenCalledOnce();
    expect(found()).toMatchObject({ outcome: 'switch', board: moonAtB, evidence: 'box_and_gps', settled: true });
  });
});

describe('a server that never answers', () => {
  it.each([
    ['the search', () => server.searchBoards.mockReturnValue(new Promise(() => {}))],
    ['a gym’s list', () => server.gymBoards.mockReturnValue(new Promise(() => {}))],
  ])('is given up on after 8 seconds of %s', async (_name, hang) => {
    slowPosition();
    location.getCurrentPositionAsync.mockImplementation(async () => positionAtB());
    hang();
    await open();
    hearBox(MOONBOARD_BOX);
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(server.searchBoards).toHaveBeenCalledOnce();
    await wait(SURROUNDINGS_TIMEOUT_MS - 1_000);
    expect(found()).toMatchObject({ outcome: 'switch', settled: false });
    await wait(1_000);
    expect(found()).toMatchObject({ outcome: 'switch', evidence: 'serial', settled: true });
  });
});

describe('a home MoonBoard with no position', () => {
  it('makes the gym next door a card, never a switch', async () => {
    const arrive = slowPosition();
    world.myBoards = [mine, testBoard('home', NO_GYM, { boardType: 'moonboard' })];
    await open();
    hearBox(MOONBOARD_BOX);
    await wait(TO_FIRST_ANSWER_MS);
    await arrive();
    await wait(MIN_TRUSTED_LISTEN_MS);
    expect(found()).toMatchObject({ outcome: 'card', boards: [moonAtB], settled: true });
  });
});
