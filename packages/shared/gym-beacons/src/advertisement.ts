import { normalizeEddystoneUid } from './identity';

const EDDYSTONE_SERVICE = /^(?:0000)?feaa(?:-0000-1000-8000-00805f9b34fb)?$/i;
const UID_FRAME = 0x00;
/** Frame type and signal at 0 m, then the ID. Two reserved bytes can follow. */
const UID_START = 2;
const UID_END = 18;

/** Whether a service UUID, short or whole, is Eddystone's. */
export const isEddystoneService = (serviceUuid: string): boolean => EDDYSTONE_SERVICE.test(serviceUuid);

/** The Eddystone-UID in the service data of one packet. Null for Eddystone's other frames (a web link, telemetry). */
export function readEddystoneUid(serviceData: Uint8Array): string | null {
  if (serviceData[0] !== UID_FRAME || serviceData.length < UID_END) {
    return null;
  }
  const hex = Array.from(serviceData.subarray(UID_START, UID_END), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
  return normalizeEddystoneUid(hex);
}
