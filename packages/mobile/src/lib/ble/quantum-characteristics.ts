// Finds the five characteristics Quantum's binary control needs on one service.

import type { Characteristic, Device } from 'react-native-ble-plx';
import {
  QUANTUM_LEGACY_SERVICE_UUID,
  QUANTUM_METADATA_CHARACTERISTIC_UUID,
  QUANTUM_NOTIFY_CHARACTERISTIC_UUID,
  QUANTUM_SERVICE_UUID,
  QUANTUM_STATE_CHARACTERISTIC_UUID,
  QUANTUM_WRITE_CHARACTERISTIC_UUID,
} from '@boardsesh/ble-protocol/quantum';

export type QuantumCharacteristics = {
  serviceUuid: string;
  notify: Characteristic;
  write: Characteristic;
  state: Characteristic;
  metadata: Characteristic;
};

function characteristicsByUuid(
  serviceUuid: string,
  characteristics: readonly Characteristic[],
): QuantumCharacteristics | undefined {
  const byUuid = new Map(characteristics.map((characteristic) => [characteristic.uuid.toLowerCase(), characteristic]));
  const notify = byUuid.get(QUANTUM_NOTIFY_CHARACTERISTIC_UUID);
  const write = byUuid.get(QUANTUM_WRITE_CHARACTERISTIC_UUID);
  const state = byUuid.get(QUANTUM_STATE_CHARACTERISTIC_UUID);
  const metadata = byUuid.get(QUANTUM_METADATA_CHARACTERISTIC_UUID);
  if (notify && write && state && metadata) {
    return {
      serviceUuid,
      notify,
      write,
      state,
      metadata,
    };
  }
  return undefined;
}

export async function discoverQuantumCharacteristics(
  device: Device,
  assertCurrent: () => void,
): Promise<QuantumCharacteristics | undefined> {
  for (const serviceUuid of [QUANTUM_SERVICE_UUID, QUANTUM_LEGACY_SERVICE_UUID]) {
    try {
      assertCurrent();
      const characteristics = await device.characteristicsForService(serviceUuid);
      assertCurrent();
      const resolved = characteristicsByUuid(serviceUuid, characteristics);
      if (resolved) {
        return resolved;
      }
    } catch {
      assertCurrent();
      // This controller generation does not expose the service; try the legacy
      // UUID. Never combine characteristics across services.
    }
  }
  return undefined;
}
