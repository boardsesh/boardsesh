import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PickDeviceOptions, PickDeviceResult } from '../../../../modules/companion-pairing/src';

const picker = vi.hoisted(() => ({ pickDevice: vi.fn() }));
vi.mock('../../../../modules/companion-pairing/src/index', () => ({
  isSystemPickerAvailable: () => true,
  pickDevice: picker.pickDevice,
}));

import { pickFromSystemList, SYSTEM_LIST_FILTERS, type SystemListTarget } from '../android-system-list';

/** Android searches the name with a Java regex; `(?i)` is the one piece of it JavaScript spells differently. */
function nameIsListed(target: SystemListTarget, name: string): boolean {
  const pattern = SYSTEM_LIST_FILTERS[target].namePattern;
  if (!pattern) {
    return false;
  }
  const ignoresCase = pattern.startsWith('(?i)');
  return new RegExp(ignoresCase ? pattern.slice(4) : pattern, ignoresCase ? 'i' : '').test(name);
}

describe("what Android's list shows", () => {
  it.each([
    'Kilter Board#K01B54@3',
    'Tension Board 2#TB21@2',
    'Decoy Board#1@3',
    'So iLL Board#77@3',
    'so-ill',
    'Touchstone#3@3',
    'Grasshopper Board#9@3',
    // A Kilter box without a serial, and a box whose owner renamed it.
    'Kilter',
    'Garage#4321@3',
    'MoonBoard A1',
    'moonboard',
    'Woods Board',
  ])('lists %s for a board', (name) => {
    expect(nameIsListed('board', name)).toBe(true);
  });

  it.each(['Galaxy Buds', 'LE-Bose QC45', 'My Kilter Fan', 'ROGUE Echo Timer', 'WLED-Wall', 'QB_123'])(
    'leaves %s out for a board',
    (name) => {
      expect(nameIsListed('board', name)).toBe(false);
    },
  );

  it('lists a board that advertises a service instead of a name', () => {
    expect(SYSTEM_LIST_FILTERS.board.serviceUuids).toHaveLength(3);
  });

  it('lists the other devices by what their own scans look for', () => {
    expect(nameIsListed('quantum', 'QB_0123')).toBe(true);
    expect(nameIsListed('quantum', 'QBB_0123')).toBe(true);
    expect(nameIsListed('quantum', 'Kilter Board#K01B54@3')).toBe(false);
    expect(nameIsListed('timer', 'ROGUE Echo Timer')).toBe(true);
    expect(nameIsListed('timer', 'Egg Timer')).toBe(false);
    expect(SYSTEM_LIST_FILTERS.wled.serviceUuids).toHaveLength(1);
  });
});

describe('pickFromSystemList', () => {
  beforeEach(() => {
    picker.pickDevice.mockReset();
  });

  it('opens the list for the target and ends it if Android never answers', async () => {
    picker.pickDevice.mockResolvedValue({ status: 'cancelled' } satisfies PickDeviceResult);
    expect(await pickFromSystemList('quantum')).toEqual({ status: 'cancelled' });
    const options = picker.pickDevice.mock.calls[0]?.[0] as PickDeviceOptions;
    expect(options.namePattern).toBe(SYSTEM_LIST_FILTERS.quantum.namePattern);
    expect(options.timeoutMs).toBeGreaterThan(0);
  });

  it('hands back a device the picker list can show', async () => {
    picker.pickDevice.mockResolvedValue({ status: 'picked', deviceId: 'AA:BB', name: 'Kilter', rssi: -51 });
    expect(await pickFromSystemList('board')).toEqual({
      status: 'picked',
      device: { deviceId: 'AA:BB', name: 'Kilter', rssi: -51 },
    });
  });

  it('copes with Android 14, which tells no signal strength', async () => {
    picker.pickDevice.mockResolvedValue({ status: 'picked', deviceId: 'AA:BB' });
    expect(await pickFromSystemList('board')).toEqual({
      status: 'picked',
      device: { deviceId: 'AA:BB', rssi: -100 },
    });
  });
});
