import type { PickDeviceOptions, PickDeviceResult } from './index';

export type { PickDeviceOptions, PickDeviceResult, PickedDevice } from './index';

export function isCompanionPairingInstalled(): boolean {
  return false;
}

export function cancelPick(): void {}

export async function forgetPicksExcept(_deviceIds: string[]): Promise<void> {}

/** A browser has its own Bluetooth chooser; Android's is for the app. */
export function isScanNeverForLocation(): boolean | null {
  return null;
}

export function isSystemPickerAvailable(): boolean {
  return false;
}

export async function pickDevice(_options: PickDeviceOptions): Promise<PickDeviceResult> {
  return { status: 'failed' };
}
