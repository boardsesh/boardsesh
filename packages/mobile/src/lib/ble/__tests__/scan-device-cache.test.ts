import { describe, it, expect } from 'vitest';
import { signalStrengthOf, upsertDiscoveredDevice } from '../scan-device-cache';
import type { DiscoveredDevice } from '../types';
import { BleEvidenceCollector } from '../controller-evidence';

// The map key is the cache's own business (name for a serial-named box, id
// otherwise); assert on the rows the picker would see.
function storedDevice(devices: Map<string, DiscoveredDevice>, deviceId: string): DiscoveredDevice | undefined {
  return [...devices.values()].find((device) => device.deviceId === deviceId);
}

// The bars the picker would draw for that row.
function storedBars(devices: Map<string, DiscoveredDevice>, deviceId: string): string {
  const device = storedDevice(devices, deviceId);
  if (!device) {
    throw new Error(`no stored device ${deviceId}`);
  }
  return signalStrengthOf(device);
}

describe('upsertDiscoveredDevice', () => {
  it('returns true and stores a first-seen device', () => {
    const devices = new Map<string, DiscoveredDevice>();
    expect(upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -50 })).toBe(true);
    expect(storedDevice(devices, 'a')?.deviceId).toBe('a');
  });

  it('re-pushes with a fresh object when the signal moves to a new bar bucket', () => {
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -85 });
    const before = storedDevice(devices, 'a');

    const pushedAgain = upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -50 });

    expect(pushedAgain).toBe(true);
    expect(storedDevice(devices, 'a')?.rssi).toBe(-50);
    expect(storedDevice(devices, 'a')).not.toBe(before);
  });

  it('keeps the stored rssi fresh inside one bucket without re-pushing', () => {
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -70 });

    expect(upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -65 })).toBe(false);
    expect(storedDevice(devices, 'a')?.rssi).toBe(-65);
  });

  it('does not flap the bars when a reading jitters around a bucket edge', () => {
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -58 });
    for (const rssi of [-62, -58, -61, -59, -63]) {
      expect(upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi })).toBe(false);
    }
    expect(upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -66 })).toBe(true);
    expect(upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -57 })).toBe(false);
    expect(upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -54 })).toBe(true);
  });

  it('steps to the bucket a big jump clears instead of staying on the old one', () => {
    const devices = new Map<string, DiscoveredDevice>();
    const upsert = (rssi: number) => upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi });
    const bars = () => storedBars(devices, 'a');

    upsert(-85);
    expect(upsert(-58)).toBe(true);
    expect(bars()).toBe('good');
    expect(upsert(-57)).toBe(false);
    expect(bars()).toBe('good');
    expect(upsert(-55)).toBe(true);
    expect(bars()).toBe('strong');

    expect(upsert(-82)).toBe(true);
    expect(bars()).toBe('good');
  });

  it('shows the last-pushed bars, not the raw reading, between pushes', () => {
    const devices = new Map<string, DiscoveredDevice>();
    const upsert = (rssi: number) => upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi });

    upsert(-58);
    expect(upsert(-62)).toBe(false);
    // A re-render now (say a board resolution lands) must still draw strong.
    expect(storedBars(devices, 'a')).toBe('strong');
    expect(upsert(-54)).toBe(false);
    expect(storedBars(devices, 'a')).toBe('strong');
  });

  it('does not keep a first-sight 127 reading, and a real reading corrects it', () => {
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: 127 });
    expect(storedDevice(devices, 'a')?.rssi).toBe(-100);
    expect(upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -55 })).toBe(true);
    expect(storedDevice(devices, 'a')?.rssi).toBe(-55);
  });

  it('ignores the CoreBluetooth unavailable reading (127)', () => {
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -70 });

    expect(upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: 127 })).toBe(false);
    expect(storedDevice(devices, 'a')?.rssi).toBe(-70);
  });

  it('enriches the stored record with recon data that arrives in a later packet', () => {
    // BLE splits the advertisement across packets: the name lands first, the
    // manufacturer/service data in a later callback with the same identity.
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -50 });

    const pushedAgain = upsertDiscoveredDevice(devices, {
      deviceId: 'a',
      name: 'Kilter Board',
      rssi: -50,
      manufacturerData: '4c000215',
      serviceData: { 'uuid-1': '0102' },
    });

    // No picker re-push (identity unchanged) but the payload must be retained.
    expect(pushedAgain).toBe(false);
    expect(storedDevice(devices, 'a')?.manufacturerData).toBe('4c000215');
    expect(storedDevice(devices, 'a')?.serviceData).toEqual({ 'uuid-1': '0102' });
  });

  it.each(['android', 'ios'])(
    'refreshes late %s evidence without re-pushing and preserves it across a signal bucket change',
    (platform) => {
      const devices = new Map<string, DiscoveredDevice>();
      const collector = new BleEvidenceCollector('connection_picker', platform, 'split-packet-scan');
      const firstEvidence = collector.observe({ deviceId: 'controller', localName: 'MoonBoard A' });
      upsertDiscoveredDevice(devices, {
        deviceId: 'controller',
        name: 'MoonBoard A',
        rssi: -70,
        evidence: firstEvidence,
      });
      const heldRow = storedDevice(devices, 'controller');
      const lateEvidence = collector.observe({
        deviceId: 'controller',
        manufacturerData: '0000313233',
        serviceData: { '0000fff0-0000-1000-8000-00805f9b34fb': '000102' },
      });
      expect(
        upsertDiscoveredDevice(devices, {
          deviceId: 'controller',
          name: 'MoonBoard A',
          rssi: -70,
          evidence: lateEvidence,
        }),
      ).toBe(false);
      expect(storedDevice(devices, 'controller')).toBe(heldRow);
      expect(heldRow?.evidence).toMatchObject({
        manufacturerData: '0000313233',
        serviceData: { '0000fff0-0000-1000-8000-00805f9b34fb': '000102' },
      });
      // A packet without evidence cannot erase bytes already heard.
      expect(
        upsertDiscoveredDevice(devices, {
          deviceId: 'controller',
          name: 'MoonBoard A',
          rssi: -70,
        }),
      ).toBe(false);
      expect(heldRow?.evidence).toBe(lateEvidence);
      expect(
        upsertDiscoveredDevice(devices, {
          deviceId: 'controller',
          name: 'MoonBoard A',
          rssi: -50,
        }),
      ).toBe(true);
      expect(storedDevice(devices, 'controller')).not.toBe(heldRow);
      expect(storedDevice(devices, 'controller')?.evidence).toBe(lateEvidence);
    },
  );

  it('merges service-data entries across packets and does not clobber existing manufacturer data', () => {
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, {
      deviceId: 'a',
      name: 'Board',
      rssi: -50,
      manufacturerData: 'aabb',
      serviceData: { 'uuid-1': '01' },
    });
    upsertDiscoveredDevice(devices, {
      deviceId: 'a',
      name: 'Board',
      rssi: -50,
      serviceData: { 'uuid-2': '02' },
    });

    const stored = storedDevice(devices, 'a');
    expect(stored?.manufacturerData).toBe('aabb');
    expect(stored?.serviceData).toEqual({ 'uuid-1': '01', 'uuid-2': '02' });
  });

  it('keeps two bare-name boxes with different ids as two rows (#5601)', () => {
    // Kilter-built boxes advertise a bare "Kilter Board" with no serial, so two
    // walls in one gym share a name. Both must stay pickable.
    const devices = new Map<string, DiscoveredDevice>();
    expect(upsertDiscoveredDevice(devices, { deviceId: 'wall-a', name: 'Kilter Board', rssi: -50 })).toBe(true);
    expect(upsertDiscoveredDevice(devices, { deviceId: 'wall-b', name: 'Kilter Board', rssi: -70 })).toBe(true);

    expect([...devices.values()].map((device) => device.deviceId)).toEqual(['wall-a', 'wall-b']);
  });

  it('keeps two MoonBoards sharing an advertised name as two rows', () => {
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, { deviceId: 'moon-a', name: 'MoonBoard A', rssi: -50 });
    upsertDiscoveredDevice(devices, { deviceId: 'moon-b', name: 'MoonBoard A', rssi: -60 });

    expect([...devices.values()].map((device) => device.deviceId)).toEqual(['moon-a', 'moon-b']);
  });

  it('still folds one serial-named box that reappears under a new peripheral id into one row', () => {
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, { deviceId: 'first-id', name: 'Kilter Board#751737@3', rssi: -50 });
    upsertDiscoveredDevice(devices, { deviceId: 'second-id', name: 'Kilter Board#751737@3', rssi: -45 });

    expect([...devices.values()].map((device) => device.deviceId)).toEqual(['second-id']);
  });

  it('drops the unnamed row when the same box later advertises its name', () => {
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, { deviceId: 'a', rssi: -50 });
    expect(upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board#751737@3', rssi: -50 })).toBe(true);
    expect([...devices.values()]).toEqual([{ deviceId: 'a', name: 'Kilter Board#751737@3', rssi: -50 }]);

    const bareNamed = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(bareNamed, { deviceId: 'b', rssi: -50 });
    expect(upsertDiscoveredDevice(bareNamed, { deviceId: 'b', name: 'Kilter Board', rssi: -50 })).toBe(true);
    expect([...bareNamed.values()]).toEqual([{ deviceId: 'b', name: 'Kilter Board', rssi: -50 }]);
  });

  it('keeps one row when one box flips between a bare name and a serial name', () => {
    // The key moves between the id and the name as the name changes; the stale
    // key for the same deviceId must be dropped each time.
    const devices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -50 });
    upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board#751737@3', rssi: -50 });
    expect(upsertDiscoveredDevice(devices, { deviceId: 'a', name: 'Kilter Board', rssi: -50 })).toBe(true);

    expect([...devices.values()]).toEqual([{ deviceId: 'a', name: 'Kilter Board', rssi: -50 }]);
  });
});
