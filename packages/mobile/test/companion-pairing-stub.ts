// modules/companion-pairing/src/index.ts reaches expo-modules-core at import, which has no native globals under
// Vitest's node env. This stub is the module as iOS and every binary built before it see it: absent. Suites that drive
// it register their own vi.mock of the same specifier; companion-pairing-module.test.ts imports the real file by its
// directory path (`…/src`, which the alias does not match) to test it.
import type { PickDeviceOptions, PickDeviceResult } from '../modules/companion-pairing/src';

export type { PickDeviceOptions, PickDeviceResult, PickedDevice } from '../modules/companion-pairing/src';

export const isScanNeverForLocation = (): boolean | null => null;
export const isCompanionPairingInstalled = (): boolean => false;
export const cancelPick = (): void => {};
export const forgetPicksExcept = async (_deviceIds: string[]): Promise<void> => {};
export const isSystemPickerAvailable = (): boolean => false;
export const pickDevice = async (_options: PickDeviceOptions): Promise<PickDeviceResult> => ({ status: 'failed' });
