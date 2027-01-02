import { beforeEach, describe, expect, it, vi } from 'vitest';

const AP = vi.hoisted(() => '0a:1b:2c:3d:4e:10');
const phone = vi.hoisted(() => ({
  platform: { OS: 'ios' },
  joinGuest: vi.fn(),
  canRead: true,
  current: null as string | null,
  setStringAsync: vi.fn(),
  sendIntent: vi.fn(),
  openAppSettings: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: phone.platform, Linking: { sendIntent: phone.sendIntent } }));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage');
  },
}));
vi.mock('expo-clipboard', () => ({ setStringAsync: phone.setStringAsync }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('../../open-app-settings', () => ({ openAppSettings: phone.openAppSettings }));
vi.mock('../../../../modules/wifi-join/src/guest', () => ({
  joinGuest: phone.joinGuest,
  canJoinGuest: () => true,
  canReadCurrentNetwork: () => phone.canRead,
  currentNetworkAmong: async (ssids: string[]) =>
    phone.current !== null && ssids.includes(phone.current) ? { ssid: phone.current, accessPoint: AP } : null,
}));

import type { ArrivalDecision } from '../../gym-arrival/arrival-decision';
import {
  notePresence,
  openArrivalsFor,
  publishArrival,
  resetArrivalStoreForTests,
} from '../../gym-arrival/arrival-store';
import { forgetGymWifi, matchCurrentWifi, resetGymWifiMemoryForTests } from '../../gym-arrival/gym-wifi-memory';
import { invalidateCredentialSnapshots } from '../../privacy/privacy-cache';
import { copyPasswordAndOpenWifiSettings, joinGymWifi } from '../join-gym-wifi';

const GYM_WIFI = { userId: 'me', gymUuid: 'gym-b', ssid: 'Gym Guest', passphrase: 'climbhard' };

/** The app found this gym, as it does on opening. That alone proves nothing. */
function arriveAt(gymUuid: string) {
  const place = { gymUuid, gymName: null, boardUuid: null, latitude: null, longitude: null };
  const found: ArrivalDecision = { outcome: 'card', boards: [], evidence: 'wifi', place };
  publishArrival(found, { userId: 'me', detectedAt: Date.now(), settled: true });
}

beforeEach(() => {
  phone.platform.OS = 'ios';
  phone.canRead = true;
  phone.current = 'Gym Guest';
  phone.joinGuest.mockReset();
  phone.setStringAsync.mockReset().mockResolvedValue(true);
  phone.sendIntent.mockReset().mockResolvedValue(undefined);
  phone.openAppSettings.mockReset().mockResolvedValue(true);
  resetGymWifiMemoryForTests(null);
  resetArrivalStoreForTests(null);
  openArrivalsFor('me');
});

describe('joinGymWifi', () => {
  it.each(['joined', 'already-joined'])(
    'remembers the gym and its access point once %s there, and keeps that to itself',
    async (outcome) => {
      arriveAt('gym-b');
      notePresence('me', 'here');
      phone.joinGuest.mockResolvedValue({ result: { outcome, confirmed: true }, accessPoint: AP });
      await expect(joinGymWifi(GYM_WIFI)).resolves.toEqual({ outcome, confirmed: true });
      expect(phone.joinGuest).toHaveBeenCalledExactlyOnceWith({ ssid: 'Gym Guest', passphrase: 'climbhard' });
      await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-b', isKnownAccessPoint: true });
    },
  );

  it('keeps a chain’s access point out of a gym the climber only looked at', async () => {
    // Standing in gym A, on the page of gym B. Both have the same guest network.
    phone.joinGuest.mockResolvedValue({ result: { outcome: 'joined', confirmed: true }, accessPoint: AP });
    arriveAt('gym-a');
    notePresence('me', 'here');
    await joinGymWifi(GYM_WIFI);
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-b', isKnownAccessPoint: false });
    // Joined from the right page, the access point says which of the two it is.
    await joinGymWifi({ ...GYM_WIFI, gymUuid: 'gym-a' });
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-a', isKnownAccessPoint: true });
  });

  it('keeps it out too when the name alone carries on a visit proven over 15 minutes ago', async () => {
    // At gym B first, then in gym A of the same chain: the name still reads as gym B.
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    phone.joinGuest.mockResolvedValue({ result: { outcome: 'already-joined', confirmed: true }, accessPoint: AP });
    arriveAt('gym-b');
    notePresence('me', 'here');
    vi.advanceTimersByTime(15 * 60_000 + 1);
    arriveAt('gym-b');
    await joinGymWifi(GYM_WIFI);
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-b', isKnownAccessPoint: false });
    vi.useRealTimers();
  });

  it('remembers the name only in a visit that nothing proves, and without one', async () => {
    phone.joinGuest.mockResolvedValue({ result: { outcome: 'joined', confirmed: true }, accessPoint: AP });
    await joinGymWifi(GYM_WIFI);
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-b', isKnownAccessPoint: false });
    arriveAt('gym-b');
    await joinGymWifi(GYM_WIFI);
    await expect(matchCurrentWifi('me')).resolves.toMatchObject({ gymUuid: 'gym-b', isKnownAccessPoint: false });
  });

  it.each([
    { outcome: 'declined' },
    { outcome: 'unsupported' },
    { outcome: 'failed', reason: 'not-confirmed' },
    // Android saved it, and can't say more.
    { outcome: 'joined', confirmed: false },
  ])('remembers nothing after %j', async (result) => {
    phone.joinGuest.mockResolvedValue({ result, accessPoint: null });
    await expect(joinGymWifi(GYM_WIFI)).resolves.toEqual(result);
    await expect(matchCurrentWifi('me')).resolves.toBeNull();
  });

  it('remembers nothing on a phone that never reads the name', async () => {
    phone.canRead = false;
    phone.joinGuest.mockResolvedValue({ result: { outcome: 'joined', confirmed: true }, accessPoint: AP });
    await joinGymWifi(GYM_WIFI);
    await expect(matchCurrentWifi('me')).resolves.toBeNull();
  });

  it('remembers nothing when the climber signed out before the phone answered', async () => {
    phone.joinGuest.mockImplementation(async () => {
      invalidateCredentialSnapshots();
      forgetGymWifi();
      return { result: { outcome: 'joined', confirmed: true }, accessPoint: AP };
    });
    await joinGymWifi(GYM_WIFI);
    await expect(matchCurrentWifi('me')).resolves.toBeNull();
  });
});

describe('copyPasswordAndOpenWifiSettings', () => {
  it('opens Android’s Wi-Fi settings with the password copied, marked sensitive and short-lived', async () => {
    vi.useFakeTimers({ now: 1_000 });
    phone.platform.OS = 'android';
    await expect(copyPasswordAndOpenWifiSettings('climbhard')).resolves.toEqual({
      copied: true,
      opened: 'wifi-settings',
    });
    expect(phone.setStringAsync).toHaveBeenCalledExactlyOnceWith('climbhard', {
      android: { isSensitive: true },
      ios: { localOnly: true, expiresAt: new Date(1_000 + 10 * 60_000) },
    });
    expect(phone.sendIntent).toHaveBeenCalledExactlyOnceWith('android.settings.WIFI_SETTINGS');
    expect(phone.openAppSettings).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('falls back to the app’s own settings page, and says so', async () => {
    phone.platform.OS = 'android';
    phone.sendIntent.mockRejectedValue(new Error('no such page'));
    await expect(copyPasswordAndOpenWifiSettings('climbhard')).resolves.toMatchObject({ opened: 'app-settings' });
    phone.platform.OS = 'ios';
    await expect(copyPasswordAndOpenWifiSettings('climbhard')).resolves.toMatchObject({ opened: 'app-settings' });
    expect(phone.sendIntent).toHaveBeenCalledOnce();
  });

  it('still opens the settings when nothing was copied', async () => {
    await expect(copyPasswordAndOpenWifiSettings()).resolves.toEqual({ copied: false, opened: 'app-settings' });
    expect(phone.setStringAsync).not.toHaveBeenCalled();
    phone.setStringAsync.mockRejectedValue(new Error('climbhard'));
    await expect(copyPasswordAndOpenWifiSettings('climbhard')).resolves.toMatchObject({ copied: false });
    phone.openAppSettings.mockResolvedValue(false);
    await expect(copyPasswordAndOpenWifiSettings()).resolves.toEqual({ copied: false, opened: null });
  });
});
