import { describe, expect, it } from 'vitest';
import {
  effectiveBoardType,
  noListedBoardMatchesSelectedType,
  summarizePickerResolution,
} from '../picker-resolution-stats';
import type { ResolvedBoardEntry } from '../resolve-serials';
import type { BleBoardConfig } from '../board-config-match';
import type { DiscoveredDevice } from '../types';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { BoardSerialConfig } from '@boardsesh/graphql/operations';

const KILTER_CONFIG: BleBoardConfig = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
const TENSION_CONFIG: BleBoardConfig = { boardName: 'tension', layoutId: 10, sizeId: 6, setIds: '12,13' };
const QUANTUM_CONFIG: BleBoardConfig = { boardName: 'quantum', layoutId: 9101, sizeId: 9201, setIds: '1' };

function savedEntry(boardType = 'kilter'): ResolvedBoardEntry {
  return {
    kind: 'saved',
    board: { name: 'Garage Kilter', boardType, layoutId: 1, sizeId: 10, setIds: '1,20' } as UserBoard,
  };
}

function recordedEntry(boardName = 'kilter'): ResolvedBoardEntry {
  return {
    kind: 'recorded',
    config: { serialNumber: 'SN-2', boardName, layoutId: 1, sizeId: 10, setIds: '1,20' } as BoardSerialConfig,
  };
}

function device(deviceId: string, name?: string): DiscoveredDevice {
  return { deviceId, name, rssi: -50 };
}

describe('summarizePickerResolution', () => {
  it.each(['QB_020099000004', 'QBB_020099000004'])('matches the Quantum family from %s', (name) => {
    const devices = [device('quantum-controller', name)];
    expect(noListedBoardMatchesSelectedType(devices, new Map(), QUANTUM_CONFIG)).toBe(false);
    expect(summarizePickerResolution(devices, new Map(), QUANTUM_CONFIG)).toMatchObject({
      matchedSelectedType: 1,
      noneMatchedSelectedType: false,
      fallbackPreview: 1,
    });
    expect(noListedBoardMatchesSelectedType(devices, new Map(), KILTER_CONFIG)).toBe(true);
  });

  it('tallies each resolution kind for a mixed device list', () => {
    const devices = [
      device('d1', 'Kilter Board#SN-1@3'), // saved
      device('d2', 'Kilter Board#SN-2@3'), // recorded
      device('d3', 'Kilter Board#SN-3@3'), // serial, unresolved → fallback preview
      device('d4', 'Tension Board#SN-4@2'), // serial, unresolved, wrong board type → no preview
      device('d5'), // nameless → fallback preview
    ];
    const resolvedBoards = new Map<string, ResolvedBoardEntry>([
      ['SN-1', savedEntry()],
      ['SN-2', recordedEntry()],
    ]);

    expect(summarizePickerResolution(devices, resolvedBoards, KILTER_CONFIG)).toEqual({
      devicesTotal: 5,
      devicesWithSerial: 4,
      resolvedSaved: 1,
      resolvedRecorded: 1,
      unresolvedWithSerial: 2,
      fallbackPreview: 2,
      noPreview: 1,
      // d1 (saved kilter), d2 (recorded kilter), d3 (kilter) match; d4 (tension)
      // mismatches; d5 (nameless) is unknown. At least one matched → not "none".
      matchedSelectedType: 3,
      mismatchedSelectedType: 1,
      unknownType: 1,
      noneMatchedSelectedType: false,
      // Opened for no particular board: nothing to group.
      targetMatchedDevices: null,
      targetUnknownDevices: null,
      targetOtherDevices: null,
    });
  });

  it('counts everything as no-preview when there is no current board config', () => {
    const devices = [device('d1', 'Kilter Board#SN-9@3'), device('d2')];

    expect(summarizePickerResolution(devices, new Map(), undefined)).toEqual({
      devicesTotal: 2,
      devicesWithSerial: 1,
      resolvedSaved: 0,
      resolvedRecorded: 0,
      unresolvedWithSerial: 1,
      fallbackPreview: 0,
      noPreview: 2,
      // No selected board: nothing can be a match or a mismatch, so both listed
      // devices land in unknownType; noneMatched only applies with a selection.
      matchedSelectedType: 0,
      mismatchedSelectedType: 0,
      unknownType: 2,
      noneMatchedSelectedType: false,
      // Opened for no particular board: nothing to group.
      targetMatchedDevices: null,
      targetUnknownDevices: null,
      targetOtherDevices: null,
    });
  });

  it('flags noneMatchedSelectedType when no listed board is the selected type', () => {
    // Selected board is tension, but the only devices are a saved kilter and an
    // unidentified non-tension board — the tension board was never discovered.
    const devices = [
      device('d1', 'Kilter Board#SN-1@3'), // saved kilter
      device('d2', 'Kilter Board#SN-7@3'), // unresolved, parses to kilter
    ];
    const resolvedBoards = new Map<string, ResolvedBoardEntry>([['SN-1', savedEntry('kilter')]]);

    const stats = summarizePickerResolution(devices, resolvedBoards, TENSION_CONFIG);
    expect(stats.matchedSelectedType).toBe(0);
    expect(stats.mismatchedSelectedType).toBe(2);
    expect(stats.unknownType).toBe(0);
    expect(stats.noneMatchedSelectedType).toBe(true);
  });

  it('returns all-zero tallies for an empty scan', () => {
    expect(summarizePickerResolution([], new Map(), KILTER_CONFIG)).toEqual({
      devicesTotal: 0,
      devicesWithSerial: 0,
      resolvedSaved: 0,
      resolvedRecorded: 0,
      unresolvedWithSerial: 0,
      fallbackPreview: 0,
      noPreview: 0,
      matchedSelectedType: 0,
      mismatchedSelectedType: 0,
      unknownType: 0,
      // No devices → nothing to match, so not flagged.
      noneMatchedSelectedType: false,
      // Opened for no particular board: nothing to group.
      targetMatchedDevices: null,
      targetUnknownDevices: null,
      targetOtherDevices: null,
    });
  });
});

describe('summarizePickerResolution for a picker opened for a known board', () => {
  const target = { boardUuid: 'qa-kilter', boardName: 'kilter' };

  function savedTargetEntry(): ResolvedBoardEntry {
    return {
      kind: 'saved',
      board: { uuid: 'qa-kilter', boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' } as UserBoard,
    };
  }

  it('counts the intended board, unidentified boxes and boards elsewhere', () => {
    const devices = [
      device('d1', 'Kilter Board#SN-1@3'), // resolves to the target
      device('d2', 'Kilter Board'), // bare-name box: unknown
      device('d3', 'Kilter Board#SN-3@3'), // unrecorded serial: unknown
      device('d4', 'Tension Board#SN-4@2'), // another board type: other
    ];
    const stats = summarizePickerResolution(devices, new Map([['SN-1', savedTargetEntry()]]), KILTER_CONFIG, target);
    expect(stats).toMatchObject({ targetMatchedDevices: 1, targetUnknownDevices: 2, targetOtherDevices: 1 });
  });

  // The sheet lists a box remembered by id in the target group; the event
  // keeps counting by serial, so `targetMatchedDevices` still means "resolved".
  it('counts a box remembered by id where its serial puts it, not as matched', () => {
    const devices = [device('d1', 'Kilter Board#SN-1@3'), device('d2', 'Kilter Board')];
    const stats = summarizePickerResolution(devices, new Map([['SN-1', savedTargetEntry()]]), KILTER_CONFIG, {
      ...target,
      rememberedDeviceId: 'd2',
    });
    expect(stats).toMatchObject({ targetMatchedDevices: 1, targetUnknownDevices: 1, targetOtherDevices: 0 });
  });

  it('counts zeros, not nulls, for an empty scan of a known board', () => {
    expect(summarizePickerResolution([], new Map(), KILTER_CONFIG, target)).toMatchObject({
      targetMatchedDevices: 0,
      targetUnknownDevices: 0,
      targetOtherDevices: 0,
    });
  });

  it('leaves the groups null for a target with no board UUID, which the picker does not filter', () => {
    const stats = summarizePickerResolution([device('d1', 'Kilter Board')], new Map(), KILTER_CONFIG, {
      boardUuid: '',
      boardName: 'kilter',
    });
    expect(stats).toMatchObject({ targetMatchedDevices: null, targetUnknownDevices: null, targetOtherDevices: null });
  });
});

describe('effectiveBoardType', () => {
  it('uses the advertised type before a serial record shared across brands', () => {
    const resolvedBoards = new Map<string, ResolvedBoardEntry>([['SN-1', savedEntry('tension')]]);
    expect(effectiveBoardType(device('d1', 'Kilter Board#SN-1@3'), resolvedBoards)).toBe('kilter');
    expect(effectiveBoardType(device('d1', 'Controller#SN-1@3'), resolvedBoards)).toBe('tension');
    expect(effectiveBoardType(device('d2', 'Tension Board#SN-9@2'), new Map())).toBe('tension'); // parsed from name
    expect(effectiveBoardType(device('d3'), new Map())).toBeUndefined(); // nameless
  });

  it('falls back to the parsed name when a resolved entry carries no usable type', () => {
    // Corrupted saved board (empty boardType → configFromResolvedEntry undefined):
    // the device is still a Tension board by its advertised name.
    const corrupted = new Map<string, ResolvedBoardEntry>([['SN-1', savedEntry('')]]);
    expect(effectiveBoardType(device('d1', 'Tension Board#SN-1@2'), corrupted)).toBe('tension');
  });
});

describe('noListedBoardMatchesSelectedType', () => {
  const resolvedKilter = new Map<string, ResolvedBoardEntry>([['SN-1', savedEntry('kilter')]]);

  it('is true when a board is selected, devices exist, but none are that type', () => {
    const devices = [device('d1', 'Kilter Board#SN-1@3'), device('d2', 'Kilter Board#SN-7@3')];
    expect(noListedBoardMatchesSelectedType(devices, resolvedKilter, TENSION_CONFIG)).toBe(true);
  });

  it('is false when at least one listed board is the selected type', () => {
    const devices = [device('d1', 'Kilter Board#SN-1@3'), device('d2', 'Tension Board#SN-7@2')];
    expect(noListedBoardMatchesSelectedType(devices, resolvedKilter, TENSION_CONFIG)).toBe(false);
  });

  it('is false with no selected board or no devices', () => {
    expect(noListedBoardMatchesSelectedType([device('d1', 'Kilter Board#SN-7@3')], new Map(), undefined)).toBe(false);
    expect(noListedBoardMatchesSelectedType([], new Map(), TENSION_CONFIG)).toBe(false);
  });
});
