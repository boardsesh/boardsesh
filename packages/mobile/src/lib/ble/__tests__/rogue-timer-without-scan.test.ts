import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnownDeviceAddress } from '../known-device-addresses-store';

// The rest timer connects by itself once its board does, so on an Android
// build that may not scan it uses the address it was paired at, or stays away.

const manager = vi.hoisted(() => ({ startDeviceScan: vi.fn(), stopDeviceScan: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' }, AppState: { currentState: 'active' } }));
vi.mock('../ble-manager', () => ({ getBleManager: () => manager }));
vi.mock('../availability', () => ({ waitForBlePoweredOn: async () => true }));
vi.mock('../use-ble-permissions', () => ({ requestBleRuntimePermissions: async () => true }));
vi.mock('../android-scan-access', () => ({
  androidScanNeedsLocation: () => true,
  readAndroidScanBlock: async () => 'location_permission',
}));
const phone = vi.hoisted(() => ({ known: [] as KnownDeviceAddress[] }));
vi.mock('../known-device-addresses-store', () => ({
  findKnownDeviceAddress: async (_kind: string, matches: (address: KnownDeviceAddress) => boolean) =>
    phone.known.find(matches) ?? null,
  rememberDeviceAddress: async () => {},
}));

import { RogueTimerController } from '../rogue-timer-ble';

beforeEach(() => {
  vi.clearAllMocks();
  phone.known = [];
});

describe('connectByName without a scan', () => {
  it('goes to the address the timer was paired at', async () => {
    phone.known = [{ kind: 'timer', deviceId: 'AA:01', name: 'ROGUE Echo Timer', savedAt: 1 }];
    const timer = new RogueTimerController();
    const connectById = vi.spyOn(timer, 'connectById').mockResolvedValue({ deviceId: 'AA:01' } as never);
    await timer.connectByName('Rogue Echo Timer');
    expect(connectById).toHaveBeenCalledExactlyOnceWith('AA:01', 'ROGUE Echo Timer');
    expect(manager.startDeviceScan).not.toHaveBeenCalled();
  });

  it('gives up quietly on a timer this phone never paired', async () => {
    const timer = new RogueTimerController();
    await expect(timer.connectByName('Rogue Echo Timer')).rejects.toThrow('without a scan');
    expect(manager.startDeviceScan).not.toHaveBeenCalled();
  });
});
