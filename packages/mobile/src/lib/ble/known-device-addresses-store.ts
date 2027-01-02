// The Bluetooth addresses of the boxes this phone has connected to, so Android
// can connect to one again without scanning for it.
//
// Aurora boards are remembered by the serial in their advertised name
// (last-connected-board-store.ts, known-board-devices-store.ts), and turning a
// serial back into a box takes a scan. An Android 12+ build without the
// `neverForLocation` promise may not scan until the climber allows location
// (android-scan-access.ts), so this keeps the missing half: which address that
// serial was last heard at. Recorded on every Android build, including those
// that still scan freely, so the update that needs it finds the boards already
// here.
//
// Android only: iOS scans without location, and its ids are not addresses.
// A box may change its address (some do after a power cut). The connect then
// fails and Android's own device list opens, whose pick is recorded here again.
//
// Nothing here connects to anything. A connect reads it after the climber's own
// tap. Cleared on sign-out (remembered-boards-sign-out.ts).

import { Platform } from 'react-native';
import { getPreference, removePreference, setPreference } from '../preference-store';
import { normalizeBoardDeviceId } from './recognized-board-devices-store';
import { bluetoothTransport } from './transport-runtime';
import type { SystemListTarget } from './android-system-list';

const KNOWN_DEVICE_ADDRESSES_KEY = 'boardsesh_known_device_addresses_v1';

export const MAX_KNOWN_DEVICE_ADDRESSES = 48;

export type KnownDeviceAddress = {
  kind: SystemListTarget;
  /** The box's Bluetooth address, upper-cased. */
  deviceId: string;
  /** The name it advertised, which carries an Aurora or Quantum serial. */
  name?: string;
  /** An identity read over the link, for boxes whose name says nothing (a WLED controller id). */
  key?: string;
  /** Epoch ms of the latest connect. */
  savedAt: number;
};

const KINDS: ReadonlySet<unknown> = new Set<SystemListTarget>(['board', 'quantum', 'timer', 'wled']);

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string';
}

function isKnownDeviceAddress(value: unknown): value is KnownDeviceAddress {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    KINDS.has(candidate.kind) &&
    typeof candidate.deviceId === 'string' &&
    candidate.deviceId.length > 0 &&
    isOptionalString(candidate.name) &&
    isOptionalString(candidate.key) &&
    typeof candidate.savedAt === 'number' &&
    Number.isFinite(candidate.savedAt)
  );
}

// Newest first, one entry per address. Every read and change runs through the
// queue, so two connects settling together can't lose one another's entry.
let addresses: readonly KnownDeviceAddress[] | null = null;
let queue: Promise<unknown> = Promise.resolve();

function enqueue<Result>(step: () => Promise<Result>, whenItFails: Result): Promise<Result> {
  const run = queue.then(step).catch(() => whenItFails);
  queue = run;
  return run;
}

async function readAddresses(): Promise<readonly KnownDeviceAddress[]> {
  if (addresses === null) {
    const stored = await getPreference<unknown>(KNOWN_DEVICE_ADDRESSES_KEY);
    addresses = Array.isArray(stored) ? stored.filter(isKnownDeviceAddress) : [];
  }
  return addresses;
}

function keepsAddresses(): boolean {
  return Platform.OS === 'android' && bluetoothTransport() === undefined;
}

/** Remember a box this phone just connected to. Does nothing off Android. Never rejects. */
export function rememberDeviceAddress(device: Omit<KnownDeviceAddress, 'savedAt'>): Promise<void> {
  if (!keepsAddresses()) {
    return Promise.resolve();
  }
  const deviceId = normalizeBoardDeviceId(device.deviceId);
  const savedAt = Date.now();
  return enqueue(async () => {
    const known = await readAddresses().catch((): readonly KnownDeviceAddress[] => []);
    const sameBox = known.find((address) => address.deviceId === deviceId && address.kind === device.kind);
    // A connect by address may not learn the advertised name: keep the one heard before.
    const name = device.name ?? sameBox?.name;
    const entry: KnownDeviceAddress = {
      kind: device.kind,
      deviceId,
      ...(name ? { name } : {}),
      ...(device.key ? { key: device.key } : {}),
      savedAt,
    };
    addresses = [entry, ...known.filter((address) => address.deviceId !== deviceId)].slice(
      0,
      MAX_KNOWN_DEVICE_ADDRESSES,
    );
    await setPreference(KNOWN_DEVICE_ADDRESSES_KEY, addresses);
  }, undefined);
}

/** The newest remembered box of `kind` that `matches`, or null. Never rejects. */
export function findKnownDeviceAddress(
  kind: SystemListTarget,
  matches: (address: KnownDeviceAddress) => boolean,
): Promise<KnownDeviceAddress | null> {
  return enqueue(
    async () => (await readAddresses()).find((address) => address.kind === kind && matches(address)) ?? null,
    null,
  );
}

/** Every remembered address, or null when they can't be read. Never rejects. */
export function knownDeviceIds(): Promise<string[] | null> {
  return enqueue(async () => (await readAddresses()).map(({ deviceId }) => deviceId), null);
}

/** Forget every box, or only those of one kind. Never rejects. */
export function clearKnownDeviceAddresses(kind?: SystemListTarget): Promise<void> {
  return enqueue(async () => {
    const kept = kind === undefined ? [] : (await readAddresses()).filter((address) => address.kind !== kind);
    addresses = kept;
    await (kept.length === 0
      ? removePreference(KNOWN_DEVICE_ADDRESSES_KEY)
      : setPreference(KNOWN_DEVICE_ADDRESSES_KEY, kept));
  }, undefined);
}
