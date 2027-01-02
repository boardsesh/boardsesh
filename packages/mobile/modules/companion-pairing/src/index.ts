import { requireOptionalNativeModule } from 'expo-modules-core';

export type PickDeviceOptions = {
  /** Java regex, searched for in the device's advertised name. */
  namePattern?: string;
  /** Full 128-bit service UUIDs. A device is listed by its name or by any of these. */
  serviceUuids?: string[];
  /** How long to wait for Android to open its list (it opens only once it hears something on Android 12). */
  timeoutMs: number;
  /** Ends this pick as 'cancelled', and keeps a list that has yet to open from opening. */
  signal?: AbortSignal;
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
  pickDevice(options: Required<Omit<PickDeviceOptions, 'signal'>>): Promise<{
    status?: string;
    deviceId?: string;
    name?: string | null;
    rssi?: number | null;
  }>;
  cancelPick(): Promise<void>;
  forgetPicksExcept(deviceIds: string[]): Promise<void>;
};

// Android only. Absent on iOS, in Expo Go and in every binary built before this
// module, all of which keep scanning as they always have.
const nativeModule = requireOptionalNativeModule<CompanionPairingNativeModule>('BoardseshCompanionPairing');

/** Whether this binary has the module at all. */
export function isCompanionPairingInstalled(): boolean {
  return nativeModule !== null;
}

// The manifest can't change under a running app, and pickers ask on every render.
let scanNeverForLocation: boolean | null = null;

/**
 * Whether the installed app promises Android never to use a scan for location
 * (`neverForLocation` on BLUETOOTH_SCAN). Null when it can't be known: no such
 * module in this binary, Android 11 and older, or a read that failed.
 */
export function isScanNeverForLocation(): boolean | null {
  try {
    scanNeverForLocation ??= nativeModule?.isScanNeverForLocation() ?? null;
  } catch {
    // Not kept: the next read may work.
  }
  return scanNeverForLocation;
}

/** Whether this phone has Android's own device picker. */
export function isSystemPickerAvailable(): boolean {
  try {
    return nativeModule?.isAvailable() ?? false;
  } catch {
    return false;
  }
}

/** End the pick that is open or still waiting for Android's list. Does nothing without one. */
export function cancelPick(): void {
  try {
    nativeModule?.cancelPick().catch(() => {});
  } catch {
    // Nothing to end.
  }
}

/** Take every earlier pick but these off the phone's companion devices. Never rejects. */
export async function forgetPicksExcept(deviceIds: string[]): Promise<void> {
  try {
    await nativeModule?.forgetPicksExcept(deviceIds);
  } catch {
    // They only take up a line in Android's settings.
  }
}

// Which pick is the newest: cancelling an older one must not end it.
let latestPick = 0;

/**
 * Opens Android's own list of nearby Bluetooth devices. It needs no location
 * permission, but Android hears nothing with Location switched off. A second
 * call ends the first as 'cancelled'. Never rejects.
 */
export async function pickDevice({
  namePattern = '',
  serviceUuids = [],
  timeoutMs,
  signal,
}: PickDeviceOptions): Promise<PickDeviceResult> {
  if (!nativeModule) {
    return { status: 'failed' };
  }
  if (signal?.aborted) {
    return { status: 'cancelled' };
  }
  latestPick += 1;
  const pick = latestPick;
  const cancel = () => {
    if (pick === latestPick) {
      cancelPick();
    }
  };
  signal?.addEventListener('abort', cancel);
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
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
