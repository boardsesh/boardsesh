// @vitest-environment jsdom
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
  secondAtB,
  setUpArrivalRuntimeWorld,
  wait,
} from './arrival-runtime-driver';
import { getCredentialGeneration } from '../../privacy/privacy-cache';
import { MIN_TRUSTED_LISTEN_MS } from '../../ble/recent-board-scan';
import { getArrivalVisit } from '../arrival-store';
import { forgetGymWifi, rememberGymWifi } from '../gym-wifi-memory';
import { FIRST_ANSWER_HOLD_MS } from '../use-arrival-scan';
import { track, wifiNetwork, world } from './arrival-runtime-harness';
import { GYM_A, GYM_B, testBoard } from './arrival-test-boards';

setUpArrivalRuntimeWorld();

const nowhere = { latitude: null, longitude: null };
/** As the gym's own list gives it: without a position. */
const listed = (uuid: string) => testBoard(uuid, { ...GYM_B, ...nowhere });
const bravo = { name: 'Bravo', latitude: GYM_B.latitude, longitude: GYM_B.longitude };

function onGymWifi(gymUuid = 'gym-b', userId = 'me') {
  rememberGymWifi({ userId, ssid: 'Gym Guest', gymUuid }, getCredentialGeneration());
  wifiNetwork.name = 'Gym Guest';
}

describe('the gym’s Wi-Fi on app open', () => {
  it('finds the gym with no box heard: a card first, a switch once the scan has listened', async () => {
    onGymWifi();
    world.gyms = { 'gym-b': { gym: bravo, boards: [listed('b1')] } };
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
    expect(JSON.stringify(track.mock.calls)).not.toMatch(/Gym Guest|gym-b|Bravo/);
  });

  it('asks between the gym’s boards, the climber’s own private one among them', async () => {
    onGymWifi();
    world.myBoards = [mine, secondAtB];
    world.gyms = { 'gym-b': { gym: bravo, boards: [listed('b1')] } };
    await open();
    await wait(FIRST_ANSWER_HOLD_MS);
    expect(found()).toMatchObject({ outcome: 'ask', boards: [{ uuid: 'b1' }, { uuid: 'b2' }] });
  });

  it('stays quiet at the active board’s own gym, and keeps the visit', async () => {
    onGymWifi('gym-a');
    world.gyms = { 'gym-a': { gym: { ...bravo, ...GYM_A, name: 'Alpha' }, boards: [mine] } };
    await open();
    await wait(SCAN_MS);
    expect(found()).toBeNull();
    expect(getArrivalVisit('me')).toMatchObject({ place: { gymUuid: 'gym-a' } });
  });

  it('gives way to the climber’s own board', async () => {
    onGymWifi();
    world.gyms = { 'gym-b': { gym: bravo, boards: [listed('b1')] } };
    await open();
    hear('111');
    await wait(SCAN_MS);
    expect(found()).toBeNull();
  });

  it('waits for the gym’s whole list and position, and never goes by the climber’s own boards there', async () => {
    onGymWifi();
    world.gyms = { 'gym-b': { gym: bravo, boards: [boardAtB], isPlaceholder: true } };
    await open();
    await wait(FIRST_ANSWER_HOLD_MS);
    expect(found()).toBeNull();
    await change({ gyms: { 'gym-b': { boards: [listed('b1')] } } });
    await wait(FIRST_ANSWER_HOLD_MS);
    expect(found()).toBeNull();
    await change({ gyms: { 'gym-b': { gym: bravo, boards: [listed('b1')] } } });
    await wait(FIRST_ANSWER_HOLD_MS);
    expect(found()).toMatchObject({ outcome: 'switch' });
  });

  it('reads the network again on the next opening', async () => {
    onGymWifi();
    world.gyms = { 'gym-b': { gym: bravo, boards: [listed('b1')] } };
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

describe('when it reads no network', () => {
  it.each([
    ['nothing was ever joined', () => {}],
    ['another account joined it', () => onGymWifi('gym-b', 'somebody else')],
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
    world.gyms = { 'gym-b': { gym: bravo, boards: [listed('b1')] } };
    arrange();
    await open();
    await wait(SCAN_MS);
    expect(wifiNetwork.read).not.toHaveBeenCalled();
    expect(found()).toBeNull();
  });
});
