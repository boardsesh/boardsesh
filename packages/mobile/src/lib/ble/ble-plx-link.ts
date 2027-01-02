// Small readings of a react-native-ble-plx device that RNBleAdapter needs and
// that hold no state of their own.

import type { BleError, Characteristic, Device } from 'react-native-ble-plx';
import type { BleDisconnectInfo } from './types';

/**
 * Find a write characteristic by service + characteristic UUID, returning
 * undefined when the service isn't present (react-native-ble-plx throws for an
 * absent service) so callers can fall back to another controller generation.
 */
export async function findWriteCharacteristic(
  device: Device,
  serviceUuid: string,
  characteristicUuid: string,
): Promise<Characteristic | undefined> {
  try {
    const characteristics = await device.characteristicsForService(serviceUuid);
    return characteristics.find(
      (characteristic) => characteristic.uuid.toLowerCase() === characteristicUuid.toLowerCase(),
    );
  } catch {
    return undefined;
  }
}

// Normalise a react-native-ble-plx disconnect error into the cross-adapter
// shape. `onDeviceDisconnected` passes null on a clean drop; an unexpected drop
// (RF loss, another central grabbing the board) carries a BleError whose
// iosErrorCode/androidErrorCode is the platform's real reason code.
export function bleErrorToDisconnectInfo(error: BleError | null): BleDisconnectInfo {
  if (!error) {
    return { source: 'ble-plx' };
  }
  return {
    source: 'ble-plx',
    bleErrorCode: error.errorCode,
    iosErrorCode: error.iosErrorCode ?? undefined,
    androidErrorCode: error.androidErrorCode ?? undefined,
    description: error.reason ?? error.message ?? undefined,
  };
}
