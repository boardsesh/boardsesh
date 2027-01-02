import { beforeEach, describe, expect, it, vi } from 'vitest';

// When an Android build may scan. Every other build and phone has to come out
// as "scan as you always have".

const phone = vi.hoisted(() => ({
  os: 'android' as string,
  version: 31,
  installed: true,
  neverForLocation: false as boolean | null,
  transport: undefined as object | undefined,
  locationOn: true as boolean | null,
  check: vi.fn(async (_permission: string) => true),
  requestMultiple: vi.fn(async (_permissions: string[]) => ({}) as Record<string, string>),
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
    get Version() {
      return phone.version;
    },
  },
  PermissionsAndroid: {
    PERMISSIONS: { ACCESS_FINE_LOCATION: 'fine', ACCESS_COARSE_LOCATION: 'coarse' },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied', NEVER_ASK_AGAIN: 'never_ask_again' },
    check: phone.check,
    requestMultiple: phone.requestMultiple,
  },
}));
vi.mock('../../../../modules/companion-pairing/src/index', () => ({
  isCompanionPairingInstalled: () => phone.installed,
  isScanNeverForLocation: () => phone.neverForLocation,
}));
vi.mock('../transport-runtime', () => ({ bluetoothTransport: () => phone.transport }));
vi.mock('../android-location-services', () => ({ getAndroidLocationServicesState: async () => phone.locationOn }));

import { androidScanNeedsLocation, readAndroidScanBlock, requestPreciseAndroidLocation } from '../android-scan-access';

beforeEach(() => {
  phone.os = 'android';
  phone.version = 31;
  phone.installed = true;
  phone.neverForLocation = false;
  phone.transport = undefined;
  phone.locationOn = true;
  phone.check.mockReset().mockResolvedValue(true);
  phone.requestMultiple.mockReset().mockResolvedValue({ fine: 'granted', coarse: 'granted' });
});

describe('a phone that scans as it always has', () => {
  it.each([
    { name: 'a build that still promises neverForLocation', change: () => (phone.neverForLocation = true) },
    {
      name: 'a binary without the module',
      change: () => {
        phone.neverForLocation = null;
        phone.installed = false;
      },
    },
    {
      name: 'Android 11, which has no such promise',
      change: () => {
        phone.neverForLocation = null;
        phone.version = 30;
      },
    },
    { name: 'iOS', change: () => (phone.os = 'ios') },
    { name: 'the browser app', change: () => (phone.os = 'web') },
    { name: 'an installed transport', change: () => (phone.transport = {}) },
  ])('$name', async ({ change }) => {
    change();
    // Both would block a build that needs location.
    phone.locationOn = false;
    phone.check.mockResolvedValue(false);

    expect(androidScanNeedsLocation()).toBe(false);
    expect(await readAndroidScanBlock()).toBeNull();
    expect(phone.check).not.toHaveBeenCalled();
  });
});

describe('a build whose scans need location', () => {
  it('may scan with precise location allowed and Location on', async () => {
    expect(androidScanNeedsLocation()).toBe(true);
    expect(await readAndroidScanBlock()).toBeNull();
    expect(phone.check).toHaveBeenCalledExactlyOnceWith('fine');
  });

  it('counts a promise it cannot read as none: the module only ships without it', async () => {
    phone.neverForLocation = null;
    phone.check.mockResolvedValue(false);
    expect(await readAndroidScanBlock()).toBe('location_permission');
  });

  it('waits for the permission', async () => {
    phone.check.mockResolvedValue(false);
    expect(await readAndroidScanBlock()).toBe('location_permission');
  });

  it('counts a check that failed as a no', async () => {
    phone.check.mockRejectedValue(new Error('no activity'));
    expect(await readAndroidScanBlock()).toBe('location_permission');
  });

  it('says Location is off first: a permission alone would not help', async () => {
    phone.locationOn = false;
    phone.check.mockResolvedValue(false);
    expect(await readAndroidScanBlock()).toBe('location_off');
  });

  it('lets the scan find out when the switch cannot be read', async () => {
    phone.locationOn = null;
    expect(await readAndroidScanBlock()).toBeNull();
  });

  it('never asks while reading', async () => {
    phone.check.mockResolvedValue(false);
    await readAndroidScanBlock();
    expect(phone.requestMultiple).not.toHaveBeenCalled();
  });
});

describe('requestPreciseAndroidLocation', () => {
  it('asks for both at once: Android 12 ignores the precise one alone', async () => {
    expect(await requestPreciseAndroidLocation()).toBe(true);
    expect(phone.requestMultiple).toHaveBeenCalledExactlyOnceWith(['fine', 'coarse']);
  });

  it.each([
    { name: 'Approximate only', answers: { fine: 'denied', coarse: 'granted' } },
    { name: 'no', answers: { fine: 'denied', coarse: 'denied' } },
    { name: 'a no Android stopped asking about', answers: { fine: 'never_ask_again', coarse: 'never_ask_again' } },
  ])('reads $name as not enough', async ({ answers }) => {
    phone.requestMultiple.mockResolvedValue(answers);
    expect(await requestPreciseAndroidLocation()).toBe(false);
  });

  it('never rejects', async () => {
    phone.requestMultiple.mockRejectedValue(new Error('no activity'));
    expect(await requestPreciseAndroidLocation()).toBe(false);
  });
});
