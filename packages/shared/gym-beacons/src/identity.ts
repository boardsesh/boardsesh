/**
 * What makes two advertisements the same device (docs/product/gym-beacons.md).
 *
 * A phone can't use a device's Bluetooth address: iPhones hide it and give each
 * phone its own id. So a device is known by what it broadcasts, either an
 * Eddystone-UID (a beacon) or its plain advertised name (a TV). iBeacon is left
 * out because iPhones hide it from an ordinary scan.
 */
export const BEACON_KINDS = ['eddystone', 'name'] as const;
export type BeaconKind = (typeof BEACON_KINDS)[number];

/** `identity` is always in the form {@link parseBeaconIdentity} gives back. */
export type BeaconIdentity = { kind: BeaconKind; identity: string };

/** 10 bytes of namespace and 6 of instance, in lower-case hex. */
const EDDYSTONE_NAMESPACE_LENGTH = 20;
const EDDYSTONE_INSTANCE_LENGTH = 12;
const EDDYSTONE_UID = /^[0-9a-f]{32}$/;

export const BEACON_NAME_MIN_LENGTH = 3;
export const BEACON_NAME_MAX_LENGTH = 64;

/** The first 10 bytes of SHA-1("boardsesh.com"), the way the Eddystone spec derives a namespace from a domain. */
export const BOARDSESH_BEACON_NAMESPACE = '3d93240b5ca7df37409d';

/** An Eddystone-UID as typed, pasted or read: any case, with spaces, dashes, colons or 0x. Null when it isn't one. */
export function normalizeEddystoneUid(uid: string): string | null {
  const hex = uid
    .toLowerCase()
    .replace(/0x/g, '')
    .replace(/[\s:-]/g, '');
  return EDDYSTONE_UID.test(hex) ? hex : null;
}

/** An advertised name without the padding some devices add. Case stays: it is part of the name. Null when unusable. */
export function normalizeBeaconName(name: string): string | null {
  const cleaned = name
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    // After the removals, which can bring a letter and its accent together.
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
  const length = Array.from(cleaned).length;
  return length >= BEACON_NAME_MIN_LENGTH && length <= BEACON_NAME_MAX_LENGTH ? cleaned : null;
}

/** The one form both the phone and the server store and compare. Null when it can't be registered. */
export function parseBeaconIdentity(kind: BeaconKind, identity: string): BeaconIdentity | null {
  const normalized = kind === 'eddystone' ? normalizeEddystoneUid(identity) : normalizeBeaconName(identity);
  return normalized === null ? null : { kind, identity: normalized };
}

export function splitEddystoneUid(uid: string): { namespace: string; instance: string } {
  return { namespace: uid.slice(0, EDDYSTONE_NAMESPACE_LENGTH), instance: uid.slice(EDDYSTONE_NAMESPACE_LENGTH) };
}

/**
 * A new ID for a gym's own beacon, to paste into the beacon maker's app: our
 * namespace and 6 random bytes. `randomBytes` comes from the platform.
 */
export function createBoardseshBeaconUid(randomBytes: (length: number) => Uint8Array): string {
  const instance = Array.from(randomBytes(EDDYSTONE_INSTANCE_LENGTH / 2), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const uid = `${BOARDSESH_BEACON_NAMESPACE}${instance}`;
  if (!EDDYSTONE_UID.test(uid)) {
    throw new Error('createBoardseshBeaconUid needs 6 random bytes');
  }
  return uid;
}
