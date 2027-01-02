import { BOARDSESH_BEACON_NAMESPACE, splitEddystoneUid, type BeaconIdentity } from './identity';

const isOneByteRepeated = (hex: string): boolean => /^([0-9a-f]{2})\1*$/.test(hex);
/** Up to 65,535: typed by hand or counted, so the next gym's beacon may have it too. */
const isSmallNumber = (hex: string): boolean => /^0+[0-9a-f]{0,4}$/.test(hex);
/** Every character one more than the last: an example somebody typed. */
const isSequence = (hex: string): boolean => '0123456789abcdef0123456789abcdef'.includes(hex);

/**
 * "ShellyPlug-a8032abe54dc": a separator, then a whole Bluetooth or Wi-Fi address.
 * Nothing shorter: "TCL 55C825" is a model, and ends in 6 hex characters.
 */
const ADDRESS_SUFFIX = /[-_ :#.]([0-9a-f]{12})$/;

/**
 * Whether other devices are likely to broadcast the same thing, as "[TV] Samsung 7
 * Series (55)" does. Such a device never counts alone: the phone needs a second
 * sign that it is at the gym.
 *
 * In doubt it is common. A wrong "unique" moves a climber to the wrong gym, while
 * a wrong "common" only asks for a second sign. So two things count alone: an ID
 * of ours, and a name that ends in the device's own address.
 */
export function isCommonIdentity({ kind, identity }: BeaconIdentity): boolean {
  if (kind === 'eddystone') {
    const { namespace, instance } = splitEddystoneUid(identity);
    return (
      namespace !== BOARDSESH_BEACON_NAMESPACE ||
      isOneByteRepeated(instance) ||
      isSmallNumber(instance) ||
      isSequence(instance)
    );
  }
  const address = ADDRESS_SUFFIX.exec(identity.toLowerCase())?.[1];
  // Only digits is a counter or a date. Only letters is "aabbccddeeff".
  return !address || !/\d/.test(address) || !/[a-f]/.test(address) || isSequence(address);
}
