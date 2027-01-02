import { describe, expect, it } from 'vitest';
import { isEddystoneService, readEddystoneUid } from '../advertisement';
import { BOARDSESH_BEACON_NAMESPACE } from '../identity';

const UID = `${BOARDSESH_BEACON_NAMESPACE}a1b2c3d4e5f6`;
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

describe('an Eddystone packet', () => {
  it('is known by its service, short or whole', () => {
    expect(isEddystoneService('FEAA')).toBe(true);
    expect(isEddystoneService('0000feaa-0000-1000-8000-00805f9b34fb')).toBe(true);
    expect(isEddystoneService('0000180f-0000-1000-8000-00805f9b34fb')).toBe(false);
  });

  it('gives its ID with and without the two reserved bytes', () => {
    expect(readEddystoneUid(bytes(`00ee${UID}0000`))).toBe(UID);
    expect(readEddystoneUid(bytes(`00ee${UID}`))).toBe(UID);
  });

  it('gives none for a web link, telemetry, a cut packet or nothing at all', () => {
    expect(readEddystoneUid(bytes(`10ee${UID}0000`))).toBeNull();
    expect(readEddystoneUid(bytes(`20ee${UID}0000`))).toBeNull();
    expect(readEddystoneUid(bytes(`00ee${UID.slice(0, 30)}`))).toBeNull();
    expect(readEddystoneUid(new Uint8Array())).toBeNull();
  });
});
