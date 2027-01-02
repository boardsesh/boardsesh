import { requireOptionalNativeModule } from 'expo-modules-core';

export type PickDeviceOptions = {
  /** Java regex, searched for in the device's advertised name. */
  namePattern?: string;
  /** Full 128-bit service UUIDs. A device is listed by its name or by any of these. */
  serviceUuids?: string[];
  /** How long to wait for Android to open its list (it opens only once it hears something on Android 12). */
  timeoutMs: number;
};

export type PickedDevice = {
  /** The Bluetooth address, upper-cased. ble-plx connects to it with no scan. */
  deviceId: string;
  name?: string;
  rssi?: number;
};

export type PickDeviceResult =
  | ({ status: 'picked' } & PickedDevice)
  /** The climber closed Android's list. */
  | { status: 'cancelled' }
  /** Android heard nothing that matches. */
  | { status: 'none_found' }
  /** No picker on this phone or in this binary, or Android refused. */
  | { status: 'failed' };

type CompanionPairingNativeModule = {
  isScanNeverForLocation(): boolean | null;
  isAvailable(): boolean;
  pickDevice(options: Required<PickDeviceOptions>): Promise<{
    status?: string;
    deviceId?: string;
    name?: string | null;
    rssi?: number | null;
  }>;
};

// Android only. Absent on iOS, in Expo Go and in every binary built before this
// module, all of which keep scanning as they always have.
const nativeModule = requireOptionalNativeModule<CompanionPairingNativeModule>('BoardseshCompanionPairing');

/**
 * Whether the installed app promises Android never to use a scan for location
 * (`neverForLocation` on BLUETOOTH_SCAN). Null when it can't be known: no such
 * module in this binary, Android 11 and older, or a read that failed.
 */
export function isScanNeverForLocation(): boolean | null {
  try {
    return nativeModule?.isScanNeverForLocation() ?? null;
  } catch {
    return null;
  }
}

/** Whether this phone has Android's own device picker. */
export function isSystemPickerAvailable(): boolean {
  try {
    return nativeModule?.isAvailable() ?? false;
  } catch {
    return false;
  }
}

/**
 * Opens Android's own list of nearby Bluetooth devices. It needs no location
 * permission, but Android hears nothing with Location switched off. A second
 * call ends the first as 'cancelled'. Never rejects.
 */
export async function pickDevice({
  namePattern = '',
  serviceUuids = [],
  timeoutMs,
}: PickDeviceOptions): Promise<PickDeviceResult> {
  if (!nativeModule) {
    return { status: 'failed' };
  }
  try {
    const answer = await nativeModule.pickDevice({ namePattern, serviceUuids, timeoutMs });
    if (answer.status === 'picked' && answer.deviceId) {
      return {
        status: 'picked',
        deviceId: answer.deviceId,
        ...(answer.name ? { name: answer.name } : {}),
        ...(typeof answer.rssi === 'number' ? { rssi: answer.rssi } : {}),
      };
    }
    return { status: answer.status === 'cancelled' || answer.status === 'none_found' ? answer.status : 'failed' };
  } catch {
    return { status: 'failed' };
  }
}
