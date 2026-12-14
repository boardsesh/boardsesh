import { normaliseSetIds, toBoardName } from '@boardsesh/board-config';
import { parseBoardTypeFromDeviceName, parseSerialNumber } from '@boardsesh/ble-protocol';
import { parseQuantumDeviceSerial } from '@boardsesh/ble-protocol/quantum';
import type { BoardName } from '@boardsesh/shared-schema';
import type { DiscoveredDevice } from './types';
import type { ResolvedBoardEntry } from './resolve-serials';

export type BleBoardConfig = {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  boardSlug?: string | null;
  /** Absent or empty on legacy/anonymous resolutions that know only geometry. */
  boardUuid?: string | null;
};

export type PickerSelectionDecision =
  | { kind: 'forward' }
  | { kind: 'mismatch'; serial: string; config: BleBoardConfig; entry: ResolvedBoardEntry };

/** The advertised family shown in the picker. Quantum verifies the model after connecting. */
export function advertisedPickerBoardType(name: string | undefined): BoardName | undefined {
  if (parseQuantumDeviceSerial(name)) {
    return 'quantum';
  }
  return parseBoardTypeFromDeviceName(name);
}

export function configFromResolvedEntry(entry: ResolvedBoardEntry): BleBoardConfig | undefined {
  if (entry.kind === 'saved') {
    const boardName = toBoardName(entry.board.boardType);
    if (!boardName) {
      return undefined;
    }
    return {
      boardName,
      layoutId: entry.board.layoutId,
      sizeId: entry.board.sizeId,
      setIds: entry.board.setIds,
      boardSlug: entry.board.slug,
      boardUuid: entry.board.uuid,
    };
  }

  const boardName = toBoardName(entry.config.boardName);
  if (!boardName) {
    return undefined;
  }
  return {
    boardName,
    layoutId: entry.config.layoutId,
    sizeId: entry.config.sizeId,
    setIds: entry.config.setIds,
    boardSlug: entry.config.boardSlug,
    boardUuid: entry.config.boardUuid,
  };
}

export function matchesBleBoardConfig(config: BleBoardConfig, currentConfig: BleBoardConfig | undefined): boolean {
  if (!currentConfig) {
    return true;
  }
  // Identical hold layouts can belong to two different physical boards. Only
  // known identities can contradict each other; anonymous resolutions use ''.
  if (config.boardUuid && currentConfig.boardUuid && config.boardUuid !== currentConfig.boardUuid) {
    return false;
  }
  return (
    config.boardName === currentConfig.boardName &&
    config.layoutId === currentConfig.layoutId &&
    config.sizeId === currentConfig.sizeId &&
    normaliseSetIds(config.setIds) === normaliseSetIds(currentConfig.setIds)
  );
}

export function decideBlePickerSelection({
  deviceId,
  devices,
  resolvedBoards,
  currentBoardConfig,
}: {
  deviceId: string;
  devices: ReadonlyArray<DiscoveredDevice>;
  resolvedBoards: ReadonlyMap<string, ResolvedBoardEntry>;
  currentBoardConfig?: BleBoardConfig;
}): PickerSelectionDecision {
  const device = devices.find((candidateDevice) => candidateDevice.deviceId === deviceId);
  const serial = device ? parseSerialNumber(device.name) : undefined;
  if (!serial) {
    return { kind: 'forward' };
  }

  const resolvedEntry = resolvedBoards.get(serial);
  if (!resolvedEntry) {
    return { kind: 'forward' };
  }

  const config = configFromResolvedEntry(resolvedEntry);
  if (!config || matchesBleBoardConfig(config, currentBoardConfig)) {
    return { kind: 'forward' };
  }

  return { kind: 'mismatch', serial, config, entry: resolvedEntry };
}
