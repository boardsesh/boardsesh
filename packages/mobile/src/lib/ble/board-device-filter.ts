import {
  AURORA_ADVERTISED_SERVICE_UUID,
  UART_SERVICE_UUID,
  REDBEARLAB_SERVICE_UUID,
  parseSerialNumber,
} from '@boardsesh/ble-protocol';
import { parseBoardTypeFromDeviceName } from '@boardsesh/ble-protocol/aurora';
import { isMoonboardDeviceName } from '@boardsesh/ble-protocol/moonboard';
import { isWoodsDeviceName } from '@boardsesh/ble-protocol/woods';
import type { BoardScanFamily } from './types';

const AURORA_SERVICE_UUID = AURORA_ADVERTISED_SERVICE_UUID.toLowerCase();
const UART_SERVICE_UUID_LOWER = UART_SERVICE_UUID.toLowerCase();
const REDBEARLAB_SERVICE_UUID_LOWER = REDBEARLAB_SERVICE_UUID.toLowerCase();
// Both MoonBoard controller generations: newer boards advertise Nordic UART,
// the original RedBearLab LED box its own service. Matches the service-UUID
// scan filters in native-ios-adapter.ts and BoardBleManager.swift.
const MOONBOARD_SERVICE_UUIDS = [UART_SERVICE_UUID_LOWER, REDBEARLAB_SERVICE_UUID_LOWER];
const STRICT_AURORA_SERIAL_SUFFIX = /#[A-Za-z0-9-]+@\d+$/;

/**
 * Decides whether a scan result looks like a climbing board. The adapters scan
 * according to the current board family: Aurora routes should not surface
 * generic UART peripherals, while MoonBoard routes still need name-based
 * matching because those controllers do not reliably advertise UART.
 *
 * Known limitation: on old iOS binaries the native scan already filters by the
 * Aurora service UUID before delivering results to JS, so those scan results
 * arrive with `serviceUuids === undefined`. When that happens this function
 * returns `true` unconditionally — device name is not checked — because the
 * native side has already vouched for the peripheral. This does not widen
 * Android or new-binary filtering; `RNBleAdapter` always passes an array
 * (possibly empty), never `undefined`.
 *
 * LOAD-BEARING NATIVE INVARIANT behind that vouch: `BoardBleModule.swift` gained
 * `getConnectedDevice` and the `serviceUuids` field on the `scanResult` payload
 * in the SAME commit (d5774dc0b). `NativeIosBleAdapter` gates unfiltered scanning
 * on `nativeBleSupportsConnectionAdoption()`, which probes `getConnectedDevice`,
 * so no shipped binary can scan unfiltered while omitting `serviceUuids` — the
 * `undefined` branch below is only ever reached on a binary whose native scan
 * really did filter. If those two capabilities are ever split across native
 * builds, an unfiltered Aurora scan would hit this branch and surface every BLE
 * peripheral in the gym. Keep them together, or replace the vouch with an
 * explicit capability flag on the payload.
 */
export function isLikelyBoardDevice({
  name,
  serviceUuids,
  scanFamily,
}: {
  name?: string;
  serviceUuids?: string[] | null;
  scanFamily: BoardScanFamily;
}): boolean {
  if (scanFamily === 'aurora') {
    // `undefined` serviceUuids only occur on old iOS binaries whose native scan
    // already filtered by the Aurora service UUID — the native side vouched for
    // the device, so trust it. RNBleAdapter always passes an array (possibly
    // empty), so this never loosens Android / new-binary filtering. `null` is
    // NOT vouched and falls through to the name checks below.
    if (serviceUuids === undefined) {
      return true;
    }
    if (serviceUuids?.some((serviceUuid) => serviceUuid.toLowerCase() === AURORA_SERVICE_UUID)) {
      return true;
    }
    if (!name) {
      return false;
    }
    if (parseBoardTypeFromDeviceName(name) !== undefined) {
      return true;
    }
    return STRICT_AURORA_SERIAL_SUFFIX.test(name.trim()) && parseSerialNumber(name) !== undefined;
  }

  if (serviceUuids?.some((serviceUuid) => MOONBOARD_SERVICE_UUIDS.includes(serviceUuid.toLowerCase()))) {
    return true;
  }

  if (!name) {
    return false;
  }
  return isMoonboardDeviceName(name) || isWoodsDeviceName(name);
}
