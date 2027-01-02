// Which gym a guest network belongs to, for the networks this climber joined
// through the app. An iPhone can say which of them it is on, and that names the
// gym (use-arrival-wifi.ts).
//
// On the phone only, stamped with the account, and gone at sign-out
// (ble/remembered-boards-sign-out.ts). Never the password. The network itself stays
// in the phone's own settings: that is the climber's, not the account's.

import { createMMKV } from 'react-native-mmkv';
import { currentNetworkAmong } from '../../../modules/wifi-join/src/guest';
import { getCredentialGeneration } from '../privacy/privacy-cache';

type KnownNetwork = { ssid: string; gymUuid: string };
/** Oldest first. */
type Kept = { userId: string; networks: readonly KnownNetwork[] };
type WifiStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;

/** The oldest go beyond this many. */
export const MAX_KNOWN_NETWORKS = 30;

const STORAGE_ID = 'boardsesh-gym-wifi-v1';
const KEY = 'networks';

let storage: WifiStorage | null | undefined;
/** Undefined until it was read. Kept in memory too, so it works without storage. */
let kept: Kept | null | undefined;

function getStorage(): WifiStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage: it lasts as long as this run of the app.
      storage = null;
    }
  }
  return storage;
}

const isRecord = (candidate: unknown): candidate is Record<string, unknown> =>
  typeof candidate === 'object' && candidate !== null;

function parseKept(stored: string | undefined): Kept | null {
  const parsed: unknown = JSON.parse(stored ?? 'null');
  if (!isRecord(parsed) || typeof parsed.userId !== 'string' || !Array.isArray(parsed.networks)) {
    return null;
  }
  const networks = parsed.networks.flatMap((network: unknown) =>
    isRecord(network) && typeof network.ssid === 'string' && typeof network.gymUuid === 'string'
      ? [{ ssid: network.ssid, gymUuid: network.gymUuid }]
      : [],
  );
  return { userId: parsed.userId, networks: networks.slice(-MAX_KNOWN_NETWORKS) };
}

function readKept(): Kept | null {
  if (kept === undefined) {
    try {
      kept = parseKept(getStorage()?.getString(KEY));
    } catch {
      kept = null;
    }
  }
  return kept;
}

/** This climber's networks. Another account's are nobody's. */
function networksOf(userId: string): readonly KnownNetwork[] {
  const mine = readKept();
  return mine?.userId === userId ? mine.networks : [];
}

/**
 * This network is at this gym. `credentialGeneration`: as it was when the join
 * began. The system's question can outlast a sign-out, and then nothing is kept.
 */
export function rememberGymWifi(
  { userId, ssid, gymUuid }: KnownNetwork & { userId: string },
  credentialGeneration: number,
): void {
  if (credentialGeneration !== getCredentialGeneration()) {
    return;
  }
  const others = networksOf(userId).filter((network) => network.ssid !== ssid || network.gymUuid !== gymUuid);
  kept = { userId, networks: [...others, { ssid, gymUuid }].slice(-MAX_KNOWN_NETWORKS) };
  try {
    getStorage()?.set(KEY, JSON.stringify(kept));
  } catch {
    // It still holds in memory for this run.
  }
}

/** Whether there is any network to ask about. */
export function hasKnownGymWifi(userId: string): boolean {
  return networksOf(userId).length > 0;
}

/**
 * The gym whose guest Wi-Fi the phone is on, or null. Null too for a name that this
 * climber joined at two gyms: a chain's gyms often share one.
 */
export async function gymOfCurrentWifi(userId: string): Promise<string | null> {
  const ssids = new Set(networksOf(userId).map((network) => network.ssid));
  const ssid = await currentNetworkAmong([...ssids]);
  // Read again: a sign-out may have come first.
  const [gym, anotherGym] = ssid === null ? [] : networksOf(userId).filter((network) => network.ssid === ssid);
  return gym && !anotherGym ? gym.gymUuid : null;
}

/** Sign-out. */
export function forgetGymWifi(): void {
  kept = null;
  try {
    getStorage()?.remove(KEY);
  } catch {
    // Stamped with the account, so the next one reads nothing of it.
  }
}

/** For tests: a cold start, with the storage handle swapped. */
export function resetGymWifiMemoryForTests(testStorage?: WifiStorage | null): void {
  storage = testStorage;
  kept = undefined;
}
