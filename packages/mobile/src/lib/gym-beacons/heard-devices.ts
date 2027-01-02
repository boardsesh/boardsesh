// What the gym's setup screen makes of the Bluetooth packets around it (docs/product/gym-beacons.md). Pure.

import {
  isCommonIdentity,
  isEddystoneService,
  normalizeBeaconName,
  readEddystoneUid,
  type BeaconIdentity,
  type BeaconKind,
} from '@boardsesh/gym-beacons';
import { isWoodsDeviceName } from '@boardsesh/ble-protocol/woods';
import { base64ToUint8Array } from '../ble/base64';
import { classifyQuickstartDevice } from '../ble/quickstart-scan-device';
import { classifyRssiStrength, isUsableRssi } from '../ble/rssi-strength';

/** The parts of a ble-plx device that are read here. */
export type HeardPacket = {
  id: string;
  /**
   * The name in the packet. Never ble-plx's `name`, which can be one this phone remembers from before: other phones
   * don't have that one.
   */
  localName: string | null;
  rssi: number | null;
  serviceUUIDs: string[] | null;
  serviceData: Record<string, string> | null;
};

/** One device that staff can register. Two that broadcast the same are one: no phone can tell them apart. */
export type HeardDevice = BeaconIdentity & {
  /** `beaconKey` of what it broadcasts. */
  key: string;
  /** What it calls itself. A beacon can have no name. */
  deviceName: string | null;
  rssi: number;
  /** The phone was next to it at some point while it listened. */
  wasClose: boolean;
  isCommon: boolean;
};

export const beaconKey = (kind: BeaconKind, identity: string): string => `${kind}:${identity}`;

/** Things people carry or wear. They leave with them, so they can't say where a climber is. */
const CARRIED =
  /\b(?:(?:iphone|ipad|macbook|airpods|(?:ear)?buds|headphones?|headset|(?:smart)?watch|fitbit|garmin|forerunner|f[eē]nix|whoop|oura|polar|coros|suunto|amazfit|mi band|smart band|hrm)(?![a-z])|pixel \d|galaxy [aszn]\d|w[hf]-1000x)/i;

/** How much a new reading counts. One reading jumps by 10 dB when somebody walks past. */
const NEW_READING = 0.3;

/** What one Bluetooth address has sent so far. */
type Sender = { uid: string | null; name: string | null; isBoard: boolean; rssi: number; wasClose: boolean };

function eddystoneUid(serviceData: HeardPacket['serviceData']): string | null {
  const entry = Object.entries(serviceData ?? {}).find(([serviceUuid]) => isEddystoneService(serviceUuid));
  const frame = entry && base64ToUint8Array(entry[1]);
  return frame ? readEddystoneUid(frame) : null;
}

/** A climbing board says which one it is by itself. */
const isBoardName = (name: string, { id, serviceUUIDs, rssi }: HeardPacket): boolean =>
  isWoodsDeviceName(name) ||
  classifyQuickstartDevice({ deviceId: id, name, serviceUuids: serviceUUIDs ?? [], rssi }) !== null;

function identityOf({ uid, name, isBoard }: Sender): BeaconIdentity | null {
  if (uid) {
    return { kind: 'eddystone', identity: uid };
  }
  const identity = name === null ? null : normalizeBeaconName(name);
  return identity === null || isBoard || CARRIED.test(identity) ? null : { kind: 'name', identity };
}

/**
 * Collects packets. They come in by the hundred each second, so `add` only files them and `list` does the work.
 * A beacon can send its ID and its name in separate packets, which is why both are kept per sender.
 */
export class HeardDevices {
  private readonly senders = new Map<string, Sender>();

  add(packet: HeardPacket): void {
    if (!isUsableRssi(packet.rssi)) {
      return;
    }
    const before = this.senders.get(packet.id);
    const name = packet.localName ?? before?.name ?? null;
    const rssi = before ? before.rssi + (packet.rssi - before.rssi) * NEW_READING : packet.rssi;
    this.senders.set(packet.id, {
      uid: eddystoneUid(packet.serviceData) ?? before?.uid ?? null,
      name,
      isBoard: before?.isBoard || (name !== null && isBoardName(name, packet)),
      rssi,
      wasClose: before?.wasClose || classifyRssiStrength(rssi) === 'strong',
    });
  }

  /** What can be registered, strongest first. */
  list(): HeardDevice[] {
    const devices = new Map<string, HeardDevice>();
    for (const sender of this.senders.values()) {
      const identity = identityOf(sender);
      if (!identity) {
        continue;
      }
      const key = beaconKey(identity.kind, identity.identity);
      const twin = devices.get(key);
      if (!twin || twin.rssi < sender.rssi) {
        devices.set(key, {
          ...identity,
          key,
          deviceName: sender.name === null ? (twin?.deviceName ?? null) : normalizeBeaconName(sender.name),
          rssi: sender.rssi,
          wasClose: sender.wasClose || (twin?.wasClose ?? false),
          isCommon: isCommonIdentity(identity),
        });
      }
    }
    return [...devices.values()].sort((one, other) => other.rssi - one.rssi);
  }
}
