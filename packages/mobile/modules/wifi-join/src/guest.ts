// A gym's guest Wi-Fi: joined like any other network, and left on the phone.
// Apart from the hotspot join in index.ts, which routes the app to a controller
// for a while and then lets go. No name or password here reaches a log or an error.
//
// This JS also reaches app builds from before these methods, and Expo web. There
// everything reads as `unsupported`.

import { requireOptionalNativeModule } from 'expo-modules-core';

export type GuestNetwork = {
  ssid: string;
  /** Empty or omitted for an open network. Otherwise a WPA2 or WPA3 personal password, 8 to 63 characters. */
  passphrase?: string;
};

export type GuestJoinResult =
  /**
   * `confirmed`: the phone was seen on the network (iPhone). Android only says it
   * saved the network, or had it already, and joins by itself from there.
   */
  | { outcome: 'joined' | 'already-joined'; confirmed: boolean }
  /** The climber said no to the system's question. On Android it can also be a save that failed: offer the password copy. */
  | { outcome: 'declined' }
  | {
      outcome: 'failed';
      /**
       * `invalid`: no network can have this name or password. `not-confirmed`
       * (iPhone): the network was kept, but the phone didn't get on it in time. A
       * wrong password and a network out of range look the same.
       */
      reason: 'invalid' | 'not-confirmed' | 'unknown';
    }
  /** Android 10 and older, a browser, or an app build from before this. */
  | { outcome: 'unsupported' };

export type GuestJoinAnswer = {
  result: GuestJoinResult;
  /** The access point (BSSID) the phone was seen on, for gym-wifi-memory.ts. iPhone only. */
  accessPoint: string | null;
};

/** A network the phone is on. `accessPoint` is null when iOS doesn't say it. */
export type CurrentNetwork = { ssid: string; accessPoint: string | null };

type GuestNativeModule = {
  canJoinGuest?(): boolean;
  joinGuest?(
    ssid: string,
    passphrase: string | null,
    confirmWithinMs: number,
  ): Promise<{ outcome?: string; confirmed?: boolean; accessPoint?: string | null }>;
  /** iPhone only. */
  currentNetworkAmong?(ssids: string[]): Promise<{ ssid: string; accessPoint?: string | null } | null>;
};

/** How long an iPhone gets to show up on a network it agreed to join. */
export const GUEST_CONFIRM_MS = 15_000;
/** Reading the current network's name is a moment's work, or no answer. */
const CURRENT_NETWORK_TIMEOUT_MS = 3_000;

const nativeModule = requireOptionalNativeModule<GuestNativeModule>('WifiJoin');

/**
 * An access point's address in one spelling: iOS drops leading zeros ("0:1a:…").
 * Null for anything else, and for the addresses that stand for "not told".
 */
function accessPointOf(bssid: string | null | undefined): string | null {
  const parts = (bssid ?? '').toLowerCase().split(':');
  if (parts.length !== 6 || parts.some((part) => !/^[0-9a-f]{1,2}$/.test(part))) {
    return null;
  }
  const address = parts.map((part) => part.padStart(2, '0')).join(':');
  return ['00:00:00:00:00:00', '02:00:00:00:00:00', 'ff:ff:ff:ff:ff:ff'].includes(address) ? null : address;
}

/** Whether `joinGuest` can do anything on this phone and app build. Asks nothing. */
export function canJoinGuest(): boolean {
  try {
    return typeof nativeModule?.joinGuest === 'function' && nativeModule.canJoinGuest?.() === true;
  } catch {
    return false;
  }
}

function isPossible({ ssid, passphrase }: GuestNetwork): boolean {
  const ssidBytes = new TextEncoder().encode(ssid).length;
  const isPassphrasePossible = !passphrase || (passphrase.length >= 8 && passphrase.length <= 63);
  return ssidBytes > 0 && ssidBytes <= 32 && isPassphrasePossible;
}

/**
 * Asks the phone to join a guest network and keep it. iPhone shows "Boardsesh
 * wants to join", Android 11 and later its own save-network screen. Resolves when
 * the climber has answered, on an iPhone once the phone is on the network too.
 * One at a time: a second call ends the first as `failed`. Never rejects.
 */
export async function joinGuest(network: GuestNetwork): Promise<GuestJoinAnswer> {
  const without = (result: GuestJoinResult): GuestJoinAnswer => ({ result, accessPoint: null });
  if (!canJoinGuest() || !nativeModule?.joinGuest) {
    return without({ outcome: 'unsupported' });
  }
  if (!isPossible(network)) {
    return without({ outcome: 'failed', reason: 'invalid' });
  }
  try {
    const { outcome, confirmed, accessPoint } = await nativeModule.joinGuest(
      network.ssid,
      network.passphrase || null,
      GUEST_CONFIRM_MS,
    );
    switch (outcome) {
      case 'joined':
      case 'already-joined':
        return { result: { outcome, confirmed: confirmed === true }, accessPoint: accessPointOf(accessPoint) };
      case 'declined':
      case 'unsupported':
        return without({ outcome });
      case 'invalid':
      case 'not-confirmed':
        return without({ outcome: 'failed', reason: outcome });
      default:
        return without({ outcome: 'failed', reason: 'unknown' });
    }
  } catch {
    return without({ outcome: 'failed', reason: 'unknown' });
  }
}

/** Whether this phone and app build can say which network they are on: iPhone only. */
export function canReadCurrentNetwork(): boolean {
  return typeof nativeModule?.currentNetworkAmong === 'function';
}

/**
 * Which of these networks the phone is on, or null for none of them or no answer.
 * iOS answers for a network this app added (docs/product/gym-arrival.md) and asks the
 * climber nothing. The name of any other network stays in native code.
 */
export async function currentNetworkAmong(ssids: readonly string[]): Promise<CurrentNetwork | null> {
  if (!nativeModule?.currentNetworkAmong || ssids.length === 0) {
    return null;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const noAnswer = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), CURRENT_NETWORK_TIMEOUT_MS);
    });
    const network = await Promise.race([nativeModule.currentNetworkAmong([...ssids]), noAnswer]);
    return network !== null && ssids.includes(network.ssid)
      ? { ssid: network.ssid, accessPoint: accessPointOf(network.accessPoint) }
      : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
