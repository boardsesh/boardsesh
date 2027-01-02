import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AndroidScanBlock } from '../android-scan-access';

// Whether a scan nobody tapped for may start. Android's half: it also has to
// know about location, or the scan on app open would fail on every launch.

const phone = vi.hoisted(() => ({
  os: 'android' as string,
  scanPermission: true as boolean | null,
  needsLocation: true,
  block: null as AndroidScanBlock | null,
  readBlock: vi.fn(),
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock('../android-scan-access', () => ({
  androidScanNeedsLocation: () => phone.needsLocation,
  readAndroidScanBlock: phone.readBlock,
}));
vi.mock('../bluetooth-authorization', () => ({
  hasBluetoothAuthorizationRead: () => true,
  readBluetoothAuthorization: () => 'allowedAlways',
}));
vi.mock('../transport-runtime', () => ({ bluetoothTransport: () => undefined }));
vi.mock('../use-ble-permissions', () => ({ hasAndroidBleScanPermissions: async () => phone.scanPermission }));

import { readSilentScanPermission } from '../read-silent-scan-permission';

beforeEach(() => {
  phone.os = 'android';
  phone.scanPermission = true;
  phone.needsLocation = true;
  phone.block = null;
  phone.readBlock.mockReset().mockImplementation(async () => phone.block);
});

describe('readSilentScanPermission', () => {
  it.each(['location_permission', 'location_off'] as const)(
    'waits for a tap while %s blocks the scan',
    async (block) => {
      phone.block = block;
      expect(await readSilentScanPermission()).toBe('needs_location');
    },
  );

  it('may scan with location allowed and on', async () => {
    expect(await readSilentScanPermission()).toBe('granted');
  });

  it('never looks at location on a build whose scans need none', async () => {
    phone.needsLocation = false;
    phone.block = 'location_off';
    expect(await readSilentScanPermission()).toBe('granted');
    expect(phone.readBlock).not.toHaveBeenCalled();
  });

  it.each([false, null])('puts a missing Bluetooth permission first (%s)', async (answer) => {
    phone.scanPermission = answer;
    phone.block = 'location_off';
    expect(await readSilentScanPermission()).toBe('not_asked');
  });

  it('leaves iOS to its own read', async () => {
    phone.os = 'ios';
    phone.block = 'location_off';
    expect(await readSilentScanPermission()).toBe('granted');
    expect(phone.readBlock).not.toHaveBeenCalled();
  });
});
