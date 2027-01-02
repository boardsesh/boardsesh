import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  current: null as string | null,
  accessPoint: null as string | null,
  asked: [] as string[][],
}));
vi.mock('react-native-mmkv', () => ({ createMMKV: vi.fn() }));
vi.mock('../../../../modules/wifi-join/src/guest', () => ({
  currentNetworkAmong: async (ssids: string[]) => {
    phone.asked.push(ssids);
    return phone.current !== null && ssids.includes(phone.current)
      ? { ssid: phone.current, accessPoint: phone.accessPoint }
      : null;
  },
}));

import { getCredentialGeneration, invalidateCredentialSnapshots } from '../../privacy/privacy-cache';
import {
  forgetGymWifi,
  hasKnownGymWifi,
  learnAccessPoint,
  matchCurrentWifi,
  MAX_ACCESS_POINTS,
  MAX_KNOWN_NETWORKS,
  rememberGymWifi,
  resetGymWifiMemoryForTests,
} from '../gym-wifi-memory';

const stored = new Map<string, string>();
const storage = {
  getString: (key: string) => stored.get(key),
  set: (key: string, next: unknown) => void stored.set(key, String(next)),
  remove: (key: string) => stored.delete(key),
};
const restart = () => resetGymWifiMemoryForTests(storage);
const remember = (ssid: string, gymUuid: string, userId = 'me', accessPoint: string | null = null) =>
  rememberGymWifi({ userId, ssid, gymUuid, accessPoint }, getCredentialGeneration());
const rememberAt = (ssid: string, gymUuid: string, accessPoint: string) => remember(ssid, gymUuid, 'me', accessPoint);
/** Two radios a chain may have bought together: all but the last digits are the same. */
const AP_1 = '0a:1b:2c:3d:4e:10';
const AP_2 = '0a:1b:2c:3d:4e:20';

beforeEach(() => {
  stored.clear();
  phone.current = null;
  phone.accessPoint = null;
  phone.asked = [];
  restart();
});

describe('gym Wi-Fi memory', () => {
  it('names the gym of the network the phone is on, after a restart too', async () => {
    remember('Alpha', 'gym-a');
    remember('Bravo', 'gym-b');
    restart();
    phone.current = 'Bravo';
    expect(hasKnownGymWifi('me')).toBe(true);
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-b' });
    phone.current = 'Home';
    await expect(matchCurrentWifi('me')).resolves.toBeNull();
    expect(phone.asked).toEqual([
      ['Alpha', 'Bravo'],
      ['Alpha', 'Bravo'],
    ]);
  });

  it('names no gym by a network joined at two of them', async () => {
    remember('Chain Guest', 'gym-a');
    remember('Chain Guest', 'gym-a');
    phone.current = 'Chain Guest';
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-a' });
    remember('Chain Guest', 'gym-b');
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: null, isKnownAccessPoint: false });
  });

  it('tells an access point seen at the gym from a name that fits, after a restart too', async () => {
    rememberAt('Gym Guest', 'gym-a', AP_1);
    restart();
    phone.current = 'Gym Guest';
    phone.accessPoint = AP_1;
    await expect(matchCurrentWifi('me')).resolves.toEqual({
      ssid: 'Gym Guest',
      gymUuid: 'gym-a',
      accessPoint: AP_1,
      isKnownAccessPoint: true,
    });
    for (const unknown of [AP_2, null]) {
      phone.accessPoint = unknown;
      await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-a', isKnownAccessPoint: false });
    }
  });

  it('tells a chain’s gyms apart by the access point, and never by one seen at both', async () => {
    rememberAt('Chain Guest', 'gym-a', AP_1);
    rememberAt('Chain Guest', 'gym-b', AP_2);
    phone.current = 'Chain Guest';
    phone.accessPoint = AP_2;
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-b', isKnownAccessPoint: true });
    rememberAt('Chain Guest', 'gym-a', AP_2);
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: null, isKnownAccessPoint: false });
  });

  it('moves an access point to the gym a serial proves, and drops it when that one isn’t on the list', async () => {
    const learn = (gymUuid: string) =>
      learnAccessPoint({ userId: 'me', ssid: 'Chain Guest', gymUuid, accessPoint: AP_1 }, getCredentialGeneration());
    remember('Chain Guest', 'gym-a');
    rememberAt('Chain Guest', 'gym-b', AP_1);
    rememberAt('Other Guest', 'gym-b', AP_2);
    phone.current = 'Chain Guest';
    phone.accessPoint = AP_1;
    learn('gym-a');
    restart();
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-a', isKnownAccessPoint: true });
    learn('gym-c');
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: null, isKnownAccessPoint: false });
    phone.current = 'Other Guest';
    phone.accessPoint = AP_2;
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-b', isKnownAccessPoint: true });
  });

  it('collects a gym’s access points, the latest ones only, and keeps them when one wasn’t told', async () => {
    const accessPoints = Array.from({ length: MAX_ACCESS_POINTS + 1 }, (_, index) => `00:00:00:00:01:${index + 10}`);
    accessPoints.forEach((accessPoint) => rememberAt('Gym Guest', 'gym-a', accessPoint));
    remember('Gym Guest', 'gym-a');
    phone.current = 'Gym Guest';
    const known = [];
    for (const accessPoint of accessPoints) {
      phone.accessPoint = accessPoint;
      known.push((await matchCurrentWifi('me'))?.isKnownAccessPoint);
    }
    expect(known).toEqual([false, ...accessPoints.slice(1).map(() => true)]);
  });

  it('is one climber’s: another account reads nothing, and takes over when it joins', async () => {
    remember('Alpha', 'gym-a');
    phone.current = 'Alpha';
    expect(hasKnownGymWifi('other')).toBe(false);
    await expect(matchCurrentWifi('other')).resolves.toBeNull();
    remember('Bravo', 'gym-b', 'other');
    expect(hasKnownGymWifi('me')).toBe(false);
  });

  it('goes at sign-out, from the phone as well, and a join that outlasts it is not kept', () => {
    remember('Alpha', 'gym-a');
    const beforeSignOut = getCredentialGeneration();
    invalidateCredentialSnapshots();
    forgetGymWifi();
    expect(stored.size).toBe(0);
    rememberGymWifi({ userId: 'me', ssid: 'Alpha', gymUuid: 'gym-a', accessPoint: AP_1 }, beforeSignOut);
    learnAccessPoint({ userId: 'me', ssid: 'Alpha', gymUuid: 'gym-a', accessPoint: AP_1 }, beforeSignOut);
    expect(stored.size).toBe(0);
    expect(hasKnownGymWifi('me')).toBe(false);
  });

  it('keeps the latest ones only, and never more', async () => {
    Array.from({ length: MAX_KNOWN_NETWORKS + 1 }, (_, index) => remember(`gym ${index}`, `gym-${index}`));
    phone.current = 'gym 0';
    await expect(matchCurrentWifi('me')).resolves.toBeNull();
    expect(phone.asked[0]).toHaveLength(MAX_KNOWN_NETWORKS);
  });

  it.each(['{', '[]', '{"userId":"me"}', '{"userId":"me","networks":[{"ssid":1}]}'])(
    'reads %s as nothing',
    (broken) => {
      stored.set('networks', broken);
      restart();
      expect(hasKnownGymWifi('me')).toBe(false);
    },
  );

  it('works for this run of the app without storage', async () => {
    resetGymWifiMemoryForTests(null);
    remember('Alpha', 'gym-a');
    phone.current = 'Alpha';
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-a' });
  });
});
