// modules/wifi-join/src/guest.ts reaches expo-modules-core at import, which has no native globals under test. Signing out
// imports it (ble/remembered-boards-sign-out.ts), so many suites do. This is that file in an app build without the guest
// join. `guest-join-module.test.ts` imports the real one by a path the alias misses.
import type { CurrentNetwork, GuestJoinAnswer, GuestNetwork } from '../modules/wifi-join/src/guest';

export type { CurrentNetwork, GuestJoinAnswer, GuestJoinResult, GuestNetwork } from '../modules/wifi-join/src/guest';

export const GUEST_CONFIRM_MS = 15_000;
export const canJoinGuest = (): boolean => false;
export const joinGuest = async (_network: GuestNetwork): Promise<GuestJoinAnswer> => ({
  result: { outcome: 'unsupported' },
  accessPoint: null,
});
export const canReadCurrentNetwork = (): boolean => false;
export const currentNetworkAmong = async (_ssids: readonly string[]): Promise<CurrentNetwork | null> => null;
