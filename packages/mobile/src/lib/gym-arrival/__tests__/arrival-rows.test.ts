import { describe, expect, it } from 'vitest';
import type { QuickstartRow } from '../../../components/board-discovery/quickstart-scan-rows';
import type { QuickstartScanDevice } from '../../ble/quickstart-scan-device';
import { normalizeBoardDeviceId } from '../../ble/recognized-board-devices-store';
import {
  ARRIVAL_MAX_SERIALS,
  buildArrivalRows,
  hasUnknownSerial,
  isBoardHeard,
  isGymConfirmed,
  positionNeed,
  serialsToLookUp,
} from '../arrival-rows';
import { GYM_A, GYM_B, heardBoard, heardMoonBoard, testBoard } from './arrival-test-boards';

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

describe('positionNeed', () => {
  const noWifi = { isPending: false, gym: null };
  it('asks for a box with no serial at once, beside a named board and without signal too', () => {
    expect(positionNeed([heardMoonBoard], 'none', false, noWifi)).toBe('box');
    expect(positionNeed([heardBoard(mine), heardMoonBoard], 'pending', false, noWifi)).toBe('box');
    expect(positionNeed([heardMoonBoard], 'failed', false, noWifi)).toBe('box');
  });

  it('asks for the climber alone only after a whole scan that named nothing', () => {
    expect(positionNeed([], 'none', true, noWifi)).toBe('position');
    expect(positionNeed([heardBoard(testBoard('', GYM_B))], 'resolved', true, noWifi)).toBe('position');
    expect(positionNeed([], 'none', false, noWifi)).toBeNull();
    expect(positionNeed([], 'pending', true, noWifi)).toBeNull();
    expect(positionNeed([], 'failed', true, noWifi)).toBeNull();
    expect(positionNeed([heardBoard(mine)], 'resolved', true, noWifi)).toBeNull();
  });

  it('waits for the gym’s Wi-Fi, and asks nothing that one has answered', () => {
    const boards = [testBoard('b1', GYM_B), testBoard('moon-b', GYM_B, { boardType: 'moonboard' })];
    const known = { isPending: false, gym: { boards, isSurelyHere: true } };
    const pending = { isPending: true, gym: null };
    expect(positionNeed([heardMoonBoard], 'none', true, pending)).toBeNull();
    expect(positionNeed([heardMoonBoard], 'none', true, known)).toBeNull();
    expect(positionNeed([], 'none', true, known)).toBeNull();
    const otherBox: QuickstartRow = {
      kind: 'bare_name',
      key: 'bare_name:tension',
      boardType: 'tension',
      rssi: -60,
      deviceId: 'tension-box',
    };
    expect(positionNeed([heardMoonBoard, otherBox], 'none', true, known)).toBe('box');
  });

  it('asks the same with only the network’s name', () => {
    const gym = { boards: [testBoard('moon-b', GYM_B, { boardType: 'moonboard' })], isSurelyHere: false };
    expect(positionNeed([heardMoonBoard], 'none', false, { isPending: false, gym })).toBe('box');
    expect(positionNeed([], 'none', true, { isPending: false, gym })).toBe('position');
  });
});

describe('isGymConfirmed', () => {
  const atB = testBoard('b1', GYM_B);

  it('takes a serial at the gym, with nothing named elsewhere', () => {
    expect(isGymConfirmed([heardBoard(atB), heardMoonBoard], 'gym-b')).toBe(true);
    expect(isGymConfirmed([heardBoard(atB, 'device_id')], 'gym-b')).toBe(false);
    expect(isGymConfirmed([heardBoard(atB), heardBoard(mine)], 'gym-b')).toBe(false);
    expect(isGymConfirmed([heardBoard(testBoard('', GYM_B))], 'gym-b')).toBe(false);
    expect(isGymConfirmed([], 'gym-b')).toBe(false);
  });
});
