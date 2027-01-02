import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ current: null as string | null, asked: [] as string[][] }));
vi.mock('react-native-mmkv', () => ({ createMMKV: vi.fn() }));
vi.mock('../../../../modules/wifi-join/src/guest', () => ({
  currentNetworkAmong: async (ssids: string[]) => {
    phone.asked.push(ssids);
    return ssids.find((ssid) => ssid === phone.current) ?? null;
  },
}));

import { getCredentialGeneration, invalidateCredentialSnapshots } from '../../privacy/privacy-cache';
import {
  forgetGymWifi,
  gymOfCurrentWifi,
  hasKnownGymWifi,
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
const remember = (ssid: string, gymUuid: string, userId = 'me') =>
  rememberGymWifi({ userId, ssid, gymUuid }, getCredentialGeneration());

beforeEach(() => {
  stored.clear();
  phone.current = null;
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
    await expect(gymOfCurrentWifi('me')).resolves.toBe('gym-b');
    phone.current = 'Home';
    await expect(gymOfCurrentWifi('me')).resolves.toBeNull();
    expect(phone.asked).toEqual([
      ['Alpha', 'Bravo'],
      ['Alpha', 'Bravo'],
    ]);
  });

  it('names no gym by a network joined at two of them', async () => {
    remember('Chain Guest', 'gym-a');
    remember('Chain Guest', 'gym-a');
    phone.current = 'Chain Guest';
    await expect(gymOfCurrentWifi('me')).resolves.toBe('gym-a');
    remember('Chain Guest', 'gym-b');
    await expect(gymOfCurrentWifi('me')).resolves.toBeNull();
  });

  it('is one climber’s: another account reads nothing, and takes over when it joins', async () => {
    remember('Alpha', 'gym-a');
    phone.current = 'Alpha';
    expect(hasKnownGymWifi('other')).toBe(false);
    await expect(gymOfCurrentWifi('other')).resolves.toBeNull();
    remember('Bravo', 'gym-b', 'other');
    expect(hasKnownGymWifi('me')).toBe(false);
  });

  it('goes at sign-out, from the phone as well, and a join that outlasts it is not kept', () => {
    remember('Alpha', 'gym-a');
    const beforeSignOut = getCredentialGeneration();
    invalidateCredentialSnapshots();
    forgetGymWifi();
    expect(stored.size).toBe(0);
    rememberGymWifi({ userId: 'me', ssid: 'Alpha', gymUuid: 'gym-a' }, beforeSignOut);
    expect(stored.size).toBe(0);
    expect(hasKnownGymWifi('me')).toBe(false);
  });

  it('keeps the latest ones only, and never more', async () => {
    Array.from({ length: MAX_KNOWN_NETWORKS + 1 }, (_, index) => remember(`gym ${index}`, `gym-${index}`));
    phone.current = 'gym 0';
    await expect(gymOfCurrentWifi('me')).resolves.toBeNull();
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
    await expect(gymOfCurrentWifi('me')).resolves.toBe('gym-a');
  });
});
