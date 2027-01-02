import { beforeEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('../../open-app-settings', () => ({ openAppSettings: phone.openAppSettings }));
vi.mock('../../../../modules/wifi-join/src/guest', () => ({
  joinGuest: phone.joinGuest,
  canJoinGuest: () => true,
  canReadCurrentNetwork: () => phone.canRead,
  currentNetworkAmong: async (ssids: string[]) => ssids.find((ssid) => ssid === phone.current) ?? null,
}));

import { forgetGymWifi, gymOfCurrentWifi, resetGymWifiMemoryForTests } from '../../gym-arrival/gym-wifi-memory';
import { invalidateCredentialSnapshots } from '../../privacy/privacy-cache';
import { copyPasswordAndOpenWifiSettings, joinGymWifi } from '../join-gym-wifi';

const GYM_WIFI = { userId: 'me', gymUuid: 'gym-b', ssid: 'Gym Guest', passphrase: 'climbhard' };

beforeEach(() => {
  phone.platform.OS = 'ios';
  phone.canRead = true;
  phone.current = 'Gym Guest';
  phone.joinGuest.mockReset();
  phone.setStringAsync.mockReset().mockResolvedValue(true);
  phone.sendIntent.mockReset().mockResolvedValue(undefined);
  phone.openAppSettings.mockReset().mockResolvedValue(true);
  resetGymWifiMemoryForTests(null);
});

describe('joinGymWifi', () => {
  it.each(['joined', 'already-joined'])('remembers the gym once %s', async (outcome) => {
    phone.joinGuest.mockResolvedValue({ outcome, confirmed: true });
    await expect(joinGymWifi(GYM_WIFI)).resolves.toEqual({ outcome, confirmed: true });
    expect(phone.joinGuest).toHaveBeenCalledExactlyOnceWith({ ssid: 'Gym Guest', passphrase: 'climbhard' });
    await expect(gymOfCurrentWifi('me')).resolves.toBe('gym-b');
  });

  it.each([
    { outcome: 'declined' },
    { outcome: 'unsupported' },
    { outcome: 'failed', reason: 'not-confirmed' },
    // Android saved it, and can't say more.
    { outcome: 'joined', confirmed: false },
  ])('remembers nothing after %j', async (result) => {
    phone.joinGuest.mockResolvedValue(result);
    await expect(joinGymWifi(GYM_WIFI)).resolves.toEqual(result);
    await expect(gymOfCurrentWifi('me')).resolves.toBeNull();
  });

  it('remembers nothing on a phone that never reads the name', async () => {
    phone.canRead = false;
    phone.joinGuest.mockResolvedValue({ outcome: 'joined', confirmed: true });
    await joinGymWifi(GYM_WIFI);
    await expect(gymOfCurrentWifi('me')).resolves.toBeNull();
  });

  it('remembers nothing when the climber signed out before the phone answered', async () => {
    phone.joinGuest.mockImplementation(async () => {
      invalidateCredentialSnapshots();
      forgetGymWifi();
      return { outcome: 'joined', confirmed: true };
    });
    await joinGymWifi(GYM_WIFI);
    await expect(gymOfCurrentWifi('me')).resolves.toBeNull();
  });
});

describe('copyPasswordAndOpenWifiSettings', () => {
  it('opens Android’s Wi-Fi settings with the password copied, marked sensitive', async () => {
    phone.platform.OS = 'android';
    await expect(copyPasswordAndOpenWifiSettings('climbhard')).resolves.toEqual({
      copied: true,
      opened: 'wifi-settings',
    });
    expect(phone.setStringAsync).toHaveBeenCalledExactlyOnceWith('climbhard', {
      android: { isSensitive: true },
      ios: { localOnly: true },
    });
    expect(phone.sendIntent).toHaveBeenCalledExactlyOnceWith('android.settings.WIFI_SETTINGS');
    expect(phone.openAppSettings).not.toHaveBeenCalled();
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
