import { AURORA_ADVERTISED_SERVICE_UUID, REDBEARLAB_SERVICE_UUID, UART_SERVICE_UUID } from '@boardsesh/ble-protocol';
import type { BoardScanFamily } from './types';

/**
 * The service UUIDs an iOS native connect scans for. An empty list is an
 * unfiltered scan.
 */
export function nativeIosScanServiceUuids(scanFamily: BoardScanFamily, supportsUnfilteredScan: boolean): string[] {
  if (scanFamily === 'aurora') {
    return [AURORA_ADVERTISED_SERVICE_UUID];
  }
  if (supportsUnfilteredScan) {
    return [];
  }
  // MoonBoard spans two controller generations: newer boards advertise Nordic
  // UART, the original RedBearLab box its own service. Filter on both when an
  // unfiltered scan isn't available.
  return [UART_SERVICE_UUID, REDBEARLAB_SERVICE_UUID];
}
