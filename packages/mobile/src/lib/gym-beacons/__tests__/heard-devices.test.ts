import { describe, expect, it } from 'vitest';
import { BOARDSESH_BEACON_NAMESPACE } from '@boardsesh/gym-beacons';
import { beaconKey, HeardDevices, type HeardPacket } from '../heard-devices';

const OURS = `${BOARDSESH_BEACON_NAMESPACE}a1b2c3d4e5f6`;
const FACTORY = 'edd1ebeac04e5defa0170000000000ff';
const TV = '[TV] Samsung 7 Series (55)';
const frame = (uid: string) => Buffer.from(`00ee${uid}0000`, 'hex').toString('base64');

const packet = (id: string, over: Partial<HeardPacket> = {}): HeardPacket => ({
  id,
  localName: null,
  rssi: -70,
  serviceUUIDs: null,
  serviceData: null,
  ...over,
});
const beacon = (id: string, uid: string, over: Partial<HeardPacket> = {}) =>
  packet(id, { serviceUUIDs: ['FEAA'], serviceData: { feaa: frame(uid) }, ...over });
const hear = (...packets: HeardPacket[]) => {
  const devices = new HeardDevices();
  packets.forEach((each) => devices.add(each));
  return devices.list();
};
const names = (...given: string[]) => hear(...given.map((localName) => packet(localName, { localName })));

describe('what can be registered', () => {
  it('is a beacon by its ID and anything else by its name', () => {
    expect(hear(beacon('a', OURS), packet('b', { localName: TV, rssi: -80 }))).toEqual([
      expect.objectContaining({
        kind: 'eddystone',
        identity: OURS,
        key: beaconKey('eddystone', OURS),
        isCommon: false,
      }),
      expect.objectContaining({ kind: 'name', identity: TV, key: beaconKey('name', TV), isCommon: true }),
    ]);
  });

  it('says that an ID from the factory is common', () => {
    expect(hear(beacon('a', FACTORY))[0]).toMatchObject({ identity: FACTORY, isCommon: true });
  });

  it('puts the ID and the name of a beacon together when they come in separate packets', () => {
    for (const packets of [
      [beacon('a', OURS), packet('a', { localName: 'KKM U1' })],
      [packet('a', { localName: 'KKM U1' }), beacon('a', OURS)],
    ]) {
      expect(hear(...packets)).toEqual([
        expect.objectContaining({ kind: 'eddystone', identity: OURS, deviceName: 'KKM U1' }),
      ]);
    }
  });

  it('is not a device without a name or an ID, nor one of Eddystone’s other frames', () => {
    const webLink = { feaa: Buffer.from('10ee0068656c6c6f', 'hex').toString('base64') };
    expect(hear(packet('a'), packet('b', { localName: '  ' }), packet('c', { serviceData: webLink }))).toEqual([]);
  });

  it('is not a climbing board: that one says which it is by itself', () => {
    expect(names('Kilter Board#751737@3', 'Tension Board#1234@2', 'MoonBoard A')).toEqual([]);
  });

  it('is not something people carry', () => {
    expect(
      names(
        'iPhone van Sam',
        'Galaxy S24',
        'Pixel 8 Pro',
        'WH-1000XM5',
        'Galaxy Buds2',
        'Apple Watch',
        'Forerunner 255',
        'JBL Headphones',
      ),
    ).toEqual([]);
    expect(names(TV, 'Chromecast', 'Shelly Plug', 'Polaris TV', 'Watchtower')).toHaveLength(5);
  });
});

describe('the list', () => {
  it('has one row for two that broadcast the same, with the stronger signal', () => {
    const [only, ...others] = hear(
      packet('a', { localName: TV, rssi: -85 }),
      packet('b', { localName: TV, rssi: -55 }),
      packet('c', { localName: TV, rssi: -75 }),
    );
    expect(others).toEqual([]);
    expect(only).toMatchObject({ rssi: -55, wasClose: true });
  });

  it('puts the strongest first', () => {
    const heard = hear(
      packet('a', { localName: 'Far TV', rssi: -90 }),
      packet('b', { localName: 'Near TV', rssi: -50 }),
    );
    expect(heard.map(({ identity }) => identity)).toEqual(['Near TV', 'Far TV']);
  });

  it('doesn’t let one odd reading move a device', () => {
    const [device] = hear(packet('a', { localName: TV, rssi: -70 }), packet('a', { localName: TV, rssi: -90 }));
    expect(device?.rssi).toBeCloseTo(-76);
  });

  it('leaves out a packet without a signal', () => {
    expect(hear(packet('a', { localName: TV, rssi: 127 }), packet('b', { localName: TV, rssi: null }))).toEqual([]);
  });

  it('remembers that the phone was next to a device', () => {
    const near = packet('a', { localName: TV, rssi: -50 });
    const far = packet('a', { localName: TV, rssi: -95 });
    expect(hear(near, far, far, far)[0]).toMatchObject({ wasClose: true });
    expect(hear(far)[0]).toMatchObject({ wasClose: false });
  });
});
