import { describe, expect, it } from 'vitest';
import type { QuickstartScanDevice } from '../../ble/quickstart-scan-device';
import { normalizeBoardDeviceId } from '../../ble/recognized-board-devices-store';
import {
  ARRIVAL_MAX_SERIALS,
  buildArrivalRows,
  hasUnknownSerial,
  isBoardHeard,
  serialsToLookUp,
} from '../arrival-rows';
import { GYM_A, GYM_B, testBoard } from './arrival-test-boards';

const serialBox = (serial: string, boardType: 'kilter' | 'tension' | null = 'kilter'): QuickstartScanDevice => ({
  kind: 'serial',
  key: serial,
  serial,
  boardType,
  deviceId: `box-${serial}`,
  name: `Box#${serial}`,
  rssi: -60,
});
const mine = testBoard('mine', GYM_A, { serialNumber: '111' });
const remembered = (serial: string, boardUuid: string) => [
  { deviceId: normalizeBoardDeviceId(`box-${serial}`), boardUuid, boardType: 'kilter' as const, savedAt: 1 },
];

describe('hasUnknownSerial', () => {
  it('is for a box with a serial this phone never used, whose type is known', () => {
    expect(hasUnknownSerial([serialBox('111')], remembered('111', 'mine'))).toBe(false);
    expect(hasUnknownSerial([serialBox('111'), serialBox('222')], remembered('111', 'mine'))).toBe(true);
    expect(hasUnknownSerial([serialBox('111', 'tension')], remembered('111', 'mine'))).toBe(true);
    expect(hasUnknownSerial([serialBox('222', null)], [])).toBe(false);
  });
});

describe('serialsToLookUp', () => {
  it('asks about the strongest 20, and never a box whose type is not known', () => {
    const devices = Array.from({ length: 25 }, (_unused, index) => serialBox(String(100 + index)));
    expect(serialsToLookUp([serialBox('1', null), ...devices])).toEqual(
      devices.slice(0, ARRIVAL_MAX_SERIALS).map((device) => device.serial),
    );
  });

  it('asks the same question whatever order the boxes were heard in', () => {
    expect(serialsToLookUp([serialBox('2'), serialBox('1')])).toEqual(
      serialsToLookUp([serialBox('1'), serialBox('2')]),
    );
  });
});

describe('isBoardHeard', () => {
  it('knows the board by its serial and type', () => {
    expect(isBoardHeard(mine, [serialBox('111')], [])).toBe(true);
    expect(isBoardHeard(mine, [serialBox('111', 'tension')], [])).toBe(false);
    expect(isBoardHeard(mine, [serialBox('111', null)], [])).toBe(false);
    expect(isBoardHeard(mine, [serialBox('222')], [])).toBe(false);
  });

  it('knows it by a box this phone has used, when its serial is not shared with the climber', () => {
    const followed = { ...mine, serialNumber: null };
    expect(isBoardHeard(followed, [serialBox('111')], remembered('111', 'mine'))).toBe(true);
    expect(isBoardHeard(followed, [serialBox('111')], remembered('111', 'other'))).toBe(false);
  });
});

describe('buildArrivalRows with no signal', () => {
  const atB = testBoard('b1', GYM_B);
  const input = {
    devices: [serialBox('222')],
    lookupBoards: [],
    recognizedDevices: remembered('222', 'b1'),
    knownBoards: [atB],
  };

  it('names a box this phone has used although it says a serial', () => {
    expect(buildArrivalRows({ ...input, lookup: 'failed' })).toContainEqual(
      expect.objectContaining({ kind: 'board', board: atB, recognizedBy: 'device_id' }),
    );
  });

  it('leaves that to the server while it can answer', () => {
    const rows = buildArrivalRows({ ...input, lookup: 'resolved' });
    expect(rows.filter((row) => row.kind === 'board')).toEqual([]);
  });
});
