import { parseSerialNumber } from '@boardsesh/ble-protocol';
import { advertisedPickerBoardType, configFromResolvedEntry, matchingPickerEntry } from './board-config-match';
import type { ResolvedBoardEntry } from './resolve-serials';
import type { DiscoveredDevice } from './types';

/**
 * Physical board identity for one picker session.
 * `rememberedDeviceId`: the BLE id of the box this phone remembers for that
 * board, when it is remembered by id (a MoonBoard or a serial-less Kilter-built
 * box) and a hang-up's 10 minutes have not run out.
 */
export type PickerBoardTarget = {
  boardUuid: string;
  boardName: string;
  rememberedDeviceId?: string;
};

/**
 * How a scanned controller relates to the board a picker session is for.
 *
 * - `target`: its serial resolves to exactly this board, or nothing on record
 *   names its board and it is the box this phone remembers for this one
 *   (`rememberedDeviceId`).
 * - `other`: it is positively a different board. Its serial resolves to
 *   another board, or its advertised board type is not the target's.
 * - `unknown`: nothing says either way. No serial (every stock MoonBoard and
 *   every bare-name Kilter or Tension box this phone doesn't remember), a
 *   serial nobody has recorded, or a recording that names no board.
 *
 * The picker lists `target`, `unknown`, then `other`. Nothing resolved in 2,521 of 2,522
 * MoonBoard pickers and half of Android Kilter pickers (30 days to 2026-10-31),
 * so hiding `unknown` as well opened those gym connects on "Your selected board
 * was not found" with nothing listed. For the same reason the picker's tips
 * treat a listed `unknown` box as possibly the climber's: a serial is recorded
 * only on a connect, and a lookup still out leaves its box `unknown`.
 */
export type PickerTargetMatch = 'target' | 'unknown' | 'other';

export function classifyPickerDevice(
  device: DiscoveredDevice,
  resolvedBoards: ReadonlyMap<string, ResolvedBoardEntry>,
  target: PickerBoardTarget,
): PickerTargetMatch {
  // Aurora serials are unique only within a board type, and the resolution map
  // is keyed by serial. A controller that says it is a Tension is never the
  // gym's Kilter, whatever its serial resolves to.
  const advertisedType = advertisedPickerBoardType(device.name);
  if (advertisedType !== undefined && advertisedType !== target.boardName) {
    return 'other';
  }

  const serial = parseSerialNumber(device.name);
  const resolvedEntry = serial ? matchingPickerEntry(resolvedBoards.get(serial), advertisedType) : undefined;
  const resolvedConfig = resolvedEntry ? configFromResolvedEntry(resolvedEntry) : null;
  if (resolvedConfig) {
    if (resolvedConfig.boardName !== target.boardName) {
      return 'other';
    }
    // A recorded geometry with no board UUID names no physical board, so it
    // cannot contradict the target. Picking it still runs the geometry check.
    if (resolvedConfig.boardUuid) {
      return resolvedConfig.boardUuid === target.boardUuid ? 'target' : 'other';
    }
  }
  // Nothing on record names this box's board. The one this phone remembers
  // for the target (by BLE id: no serial to resolve) is the target's own.
  return target.rememberedDeviceId !== undefined && device.deviceId === target.rememberedDeviceId
    ? 'target'
    : 'unknown';
}

/** The box is the board this picker is for. Never true for a picker with no saved board. */
export function isPickerTarget(
  device: DiscoveredDevice,
  resolvedBoards: ReadonlyMap<string, ResolvedBoardEntry>,
  target: PickerBoardTarget | undefined,
): boolean {
  return !!target?.boardUuid && classifyPickerDevice(device, resolvedBoards, target) === 'target';
}

export type PickerDeviceGroups = Record<PickerTargetMatch, DiscoveredDevice[]>;

/**
 * Split a scan into the three groups, keeping scan order inside each. Used by
 * the picker sheet and the picker analytics.
 */
export function groupPickerDevices(
  devices: ReadonlyArray<DiscoveredDevice>,
  resolvedBoards: ReadonlyMap<string, ResolvedBoardEntry>,
  target: PickerBoardTarget,
): PickerDeviceGroups {
  const groups: PickerDeviceGroups = { target: [], unknown: [], other: [] };
  for (const device of devices) {
    groups[classifyPickerDevice(device, resolvedBoards, target)].push(device);
  }
  return groups;
}

/** Every nearby controller stays selectable. A saved board changes priority only. */
export function listPickerDevices(
  devices: DiscoveredDevice[],
  resolvedBoards: ReadonlyMap<string, ResolvedBoardEntry>,
  target: PickerBoardTarget | undefined,
) {
  if (!target?.boardUuid) {
    return { listedDevices: devices, targetNotListed: false };
  }
  const groups = groupPickerDevices(devices, resolvedBoards, target);
  // A bare or unresolved box could be the selected board.
  const targetNotListed = devices.length > 0 && groups.other.length === devices.length;
  return { listedDevices: [...groups.target, ...groups.unknown, ...groups.other], targetNotListed };
}
