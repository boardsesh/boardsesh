import { vi, type Mock } from 'vitest';
import type { DevicePickerFn } from '../types';

export function androidConnectError(errorCode = 201, androidErrorCode?: number): Error {
  const error = new Error('Android GATT connect failed') as Error & {
    errorCode: number;
    androidErrorCode: number | null;
    iosErrorCode: null;
  };
  error.name = 'BleError';
  error.errorCode = errorCode;
  error.androidErrorCode = androidErrorCode ?? null;
  error.iosErrorCode = null;
  return error;
}

export function prepareSelectedDevice(
  mockBleManager: { startDeviceScan: Mock; onDeviceDisconnected: Mock },
  deviceId = 'retry-device',
) {
  const devicePicker = vi.fn<DevicePickerFn>(() => Promise.resolve(deviceId));
  mockBleManager.startDeviceScan.mockImplementation(
    (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
      callback(null, {
        id: deviceId,
        localName: 'Kilter Board#RETRY@3',
        name: 'Kilter Board#RETRY@3',
        rssi: -40,
        serviceUUIDs: ['aurora-uuid'],
      });
    },
  );
  mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });

  const characteristic = {
    uuid: 'uart-write-uuid',
    isWritableWithoutResponse: true,
    writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
    writeWithResponse: vi.fn().mockResolvedValue(undefined),
  };
  const deviceWithServices = {
    id: deviceId,
    characteristicsForService: vi.fn().mockResolvedValue([characteristic]),
    discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
  };
  const connectedDevice = {
    id: deviceId,
    mtu: 23,
    requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
    discoverAllServicesAndCharacteristics: vi.fn().mockResolvedValue(deviceWithServices),
  };
  return { devicePicker, connectedDevice, deviceWithServices };
}
