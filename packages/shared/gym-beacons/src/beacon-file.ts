import type { BeaconIdentity } from './identity';

/**
 * The gym beacon file, version 1: the wire format of
 * `GET https://ws.boardsesh.com/gyms/map/beacons-v1.json`.
 *
 * Phones download it and match what they hear on the phone, so nothing a phone
 * hears is ever sent to us, and it works with no signal. It names a device only
 * by a hash: a gym's TV name is nobody's business, though a hash of a guessable
 * name is no secret either.
 *
 * Installed bundles read this file for months. Readers ignore unknown keys and
 * extra tuple entries. Changing the meaning of a field that exists is a v2 at a
 * new path.
 */

/** Under `/gyms/map/`, so Cloudflare's rule for the gym map caches it as well. */
export const GYM_BEACON_FILE_PATH = '/gyms/map/beacons-v1.json';
export const GYM_BEACON_FILE_VERSION = 1;

export interface GymBeaconFileV1 {
  v: typeof GYM_BEACON_FILE_VERSION;
  /** ISO-8601 UTC instant the backend built this file. */
  generatedAt: string;
  /** Only gyms that a beacon below points at. */
  gyms: GymBeaconFileGym[];
  beacons: GymBeaconFileEntry[];
}

export interface GymBeaconFileGym {
  uuid: string;
  name: string;
  /** The gym's pin, or null without one: then location can't be the second sign. */
  lat: number | null;
  lng: number | null;
  /** The boards an anonymous visitor sees listed there. One means a beacon at reception settles the board. */
  boards: string[];
}

/** `boardUuid` is null for a device that only says which gym it is. `needsSecondSign` is 1 for a common one. */
export type GymBeaconFileEntry = readonly [
  key: string,
  gymIndex: number,
  boardUuid: string | null,
  needsSecondSign: 0 | 1,
  ...later: unknown[],
];

const KEY_LENGTH = 16;

/** How the file names a device. `sha256Hex` comes from the platform; 64 bits are plenty for a few thousand devices. */
export function beaconLookupKey({ kind, identity }: BeaconIdentity, sha256Hex: (text: string) => string): string {
  return sha256Hex(`${kind}:${identity}`).slice(0, KEY_LENGTH).toLowerCase();
}

/** The envelope only. Readers check each row as they use it. */
export function isGymBeaconFileV1(file: unknown): file is GymBeaconFileV1 {
  if (typeof file !== 'object' || file === null) {
    return false;
  }
  const envelope = file as Partial<Record<keyof GymBeaconFileV1, unknown>>;
  return (
    envelope.v === GYM_BEACON_FILE_VERSION &&
    typeof envelope.generatedAt === 'string' &&
    Array.isArray(envelope.gyms) &&
    Array.isArray(envelope.beacons)
  );
}
