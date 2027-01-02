import { splitEddystoneUid, type BeaconIdentity } from './identity';

/**
 * Namespaces that beacon makers put on every unit they ship. The instance is
 * sometimes unique, but nothing says so, and a wrong "unique" moves a climber to
 * the wrong gym while a wrong "common" only asks for a second sign.
 */
const FACTORY_NAMESPACES: ReadonlySet<string> = new Set([
  // KKM, also sold as Blue Charm: "kkmcn.com" in ASCII.
  '6b6b6d636e2e636f6d01',
  // The sample namespace of many Eddystone SDKs, shipped by several makers.
  'edd1ebeac04e5defa017',
]);

const isOneByteRepeated = (hex: string): boolean => /^([0-9a-f]{2})\1*$/.test(hex);
/** 1, 2, 3… up to 255: counted by hand or by a factory, so another beacon has it too. */
const isSmallNumber = (hex: string): boolean => /^0+[0-9a-f]{0,2}$/.test(hex);

/** "ShellyPlug-a8032abe54dc": a separator, then 6 or more hex characters with a digit among them. */
const SERIAL_SUFFIX = /[-_ :#.]([0-9a-f]{6,})$/i;

/**
 * Whether other devices of the same make are likely to broadcast the same thing,
 * as "[TV] Samsung 7 Series (55)" does. Such a device never counts alone: the
 * phone needs a second sign that it is at the gym.
 *
 * Every name is common unless it ends in what looks like a serial number.
 */
export function isCommonIdentity({ kind, identity }: BeaconIdentity): boolean {
  if (kind === 'eddystone') {
    const { namespace, instance } = splitEddystoneUid(identity);
    return (
      FACTORY_NAMESPACES.has(namespace) ||
      isOneByteRepeated(namespace) ||
      isOneByteRepeated(instance) ||
      isSmallNumber(instance)
    );
  }
  const suffix = SERIAL_SUFFIX.exec(identity)?.[1];
  return !suffix || !/\d/.test(suffix) || /^(.)\1*$/.test(suffix);
}
