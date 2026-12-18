import { boardBleNative } from '../../../modules/live-activity/src/index';

/**
 * True when the running binary ships the newer BoardBle native surface
 * (`getConnectedDevice`, the `connected` event, unfiltered scanning). JS rides
 * OTA updates onto older binaries, so every new native capability is gated on
 * this check.
 */
export function nativeBleSupportsConnectionAdoption(): boolean {
  return typeof boardBleNative?.getConnectedDevice === 'function';
}

/** Only a binary with both halves can bind configuration to one connection attempt. */
export function nativeBleSupportsPreparedConnections(): boolean {
  return (
    typeof boardBleNative?.prepareBoardConnection === 'function' &&
    typeof boardBleNative?.connectPreparedBoard === 'function'
  );
}

/**
 * True when this binary's Swift BLE layer can encode and drive `boardName`
 * natively (packet builder + manager dispatch + write type). Binaries ≥ #3314
 * export the supported set as the `nativeBoardControlBoards` constant; on
 * older binaries (and on Android, where the module is null) the constant is
 * absent and the pre-#3314 surface applies — everything except Woods, whose
 * frames the old Swift encoder would misencode as Aurora.
 */
export function nativeBleSupportsBoard(boardName: string | undefined): boolean {
  // An unknown board is never claimed as natively drivable — a caller without
  // a board name gets the safe ble-plx / hidden-controls answer on every
  // binary generation.
  if (boardName === undefined) {
    return false;
  }
  const supportedBoards = boardBleNative?.nativeBoardControlBoards;
  if (Array.isArray(supportedBoards)) {
    return supportedBoards.includes(boardName);
  }
  return boardName !== 'woods';
}
