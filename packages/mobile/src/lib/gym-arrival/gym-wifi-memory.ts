// Which gym a guest network belongs to, for the networks this climber joined
// through the app. An iPhone can say which of them it is on (use-arrival-wifi.ts).
//
// A network's name is no gym: chains share one, and many are just "Guest". So
// the access points seen at the gym are kept too, and only one of those says where
// the climber is. They are compared whole. The radios of one box often differ in
// the last digits only, but so do boxes bought together, and a chain buys its boxes
// together.
//
// On the phone only, stamped with the account, and gone at sign-out
// (ble/remembered-boards-sign-out.ts). Never the password. The network itself stays
// in the phone's own settings: that is the climber's, not the account's.

import { createMMKV } from 'react-native-mmkv';
import { currentNetworkAmong } from '../../../modules/wifi-join/src/guest';
import { getCredentialGeneration } from '../privacy/privacy-cache';

/** `accessPoints`: the ones seen at this gym, oldest first. */
type KnownNetwork = { ssid: string; gymUuid: string; accessPoints: readonly string[] };
type SeenNetwork = { userId: string; ssid: string; gymUuid: string; accessPoint: string | null };
/** Oldest first. */
type Kept = { userId: string; networks: readonly KnownNetwork[] };
type WifiStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;

/** The oldest go beyond this many. */
export const MAX_KNOWN_NETWORKS = 30;
/** Of one network at one gym. A big gym has a few boxes, each with two or three radios. */
export const MAX_ACCESS_POINTS = 12;

/** What a network the phone is on says about where it is. */
export type GymWifiMatch = {
  ssid: string;
  /** Null when it fits two gyms. */
  gymUuid: string | null;
  accessPoint: string | null;
  /** Seen at this gym before. False when only the name is the same. */
  isKnownAccessPoint: boolean;
};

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

const parseAccessPoints = (stored: unknown): string[] =>
  Array.isArray(stored)
    ? stored.filter((accessPoint: unknown) => typeof accessPoint === 'string').slice(-MAX_ACCESS_POINTS)
    : [];

function parseKept(stored: string | undefined): Kept | null {
  const parsed: unknown = JSON.parse(stored ?? 'null');
  if (!isRecord(parsed) || typeof parsed.userId !== 'string' || !Array.isArray(parsed.networks)) {
    return null;
  }
  const networks = parsed.networks.flatMap((network: unknown) =>
    isRecord(network) && typeof network.ssid === 'string' && typeof network.gymUuid === 'string'
      ? [{ ssid: network.ssid, gymUuid: network.gymUuid, accessPoints: parseAccessPoints(network.accessPoints) }]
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

function keep(networksOfOne: Kept): void {
  kept = networksOfOne;
  try {
    getStorage()?.set(KEY, JSON.stringify(kept));
  } catch {
    // It still holds in memory for this run.
  }
}

const withAccessPoint = (seen: readonly string[], accessPoint: string): string[] =>
  [...seen.filter((earlier) => earlier !== accessPoint), accessPoint].slice(-MAX_ACCESS_POINTS);

/**
 * This network is at this gym. `accessPoint` only when the climber was proven to be
 * there (`isShownToBeAt`), and null otherwise: a chain's other gyms have the network too.
 * `credentialGeneration`: as it was when the join or the read began. Both can
 * outlast a sign-out, and then nothing is kept.
 */
export function rememberGymWifi(
  { userId, ssid, gymUuid, accessPoint }: SeenNetwork,
  credentialGeneration: number,
): void {
  if (credentialGeneration !== getCredentialGeneration()) {
    return;
  }
  const isThis = (network: KnownNetwork) => network.ssid === ssid && network.gymUuid === gymUuid;
  const networks = networksOf(userId);
  const latest = networks.at(-1);
  if (latest && isThis(latest) && (accessPoint === null || latest.accessPoints.at(-1) === accessPoint)) {
    return;
  }
  const seenBefore = networks.find(isThis)?.accessPoints ?? [];
  const accessPoints = accessPoint === null ? seenBefore : withAccessPoint(seenBefore, accessPoint);
  const others = networks.filter((network) => !isThis(network));
  keep({ userId, networks: [...others, { ssid, gymUuid, accessPoints }].slice(-MAX_KNOWN_NETWORKS) });
}

/**
 * The climber is at this gym, by a board's serial, so the access point is here and
 * nowhere else. It goes from any other gym it was kept under, and is kept here when
 * the climber has joined this gym's network.
 */
export function learnAccessPoint(
  { userId, ssid, gymUuid, accessPoint }: SeenNetwork & { accessPoint: string },
  credentialGeneration: number,
): void {
  if (credentialGeneration !== getCredentialGeneration()) {
    return;
  }
  const networks = networksOf(userId);
  const isMisplaced = (network: KnownNetwork) =>
    network.ssid === ssid && (network.gymUuid === gymUuid) !== network.accessPoints.includes(accessPoint);
  if (!networks.some(isMisplaced)) {
    return;
  }
  keep({
    userId,
    networks: networks.map((network) => {
      if (!isMisplaced(network)) {
        return network;
      }
      const accessPoints =
        network.gymUuid === gymUuid
          ? withAccessPoint(network.accessPoints, accessPoint)
          : network.accessPoints.filter((seen) => seen !== accessPoint);
      return { ...network, accessPoints };
    }),
  });
}

/** Whether there is any network to ask about. */
export function hasKnownGymWifi(userId: string): boolean {
  return networksOf(userId).length > 0;
}

/**
 * The network on the list that the phone is on, or null, and the gym it is at as far
 * as it can say: by its access point, or else by its name.
 */
export async function matchCurrentWifi(userId: string): Promise<GymWifiMatch | null> {
  const ssids = new Set(networksOf(userId).map((network) => network.ssid));
  const current = await currentNetworkAmong([...ssids]);
  if (current === null) {
    return null;
  }
  const { ssid, accessPoint } = current;
  // Read again: a sign-out may have come first.
  const named = networksOf(userId).filter((network) => network.ssid === ssid);
  const seenHere = named.filter(({ accessPoints }) => accessPoint !== null && accessPoints.includes(accessPoint));
  const [gym, anotherGym] = seenHere.length > 0 ? seenHere : named;
  return gym
    ? { ssid, gymUuid: anotherGym ? null : gym.gymUuid, accessPoint, isKnownAccessPoint: seenHere.length === 1 }
    : null;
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
