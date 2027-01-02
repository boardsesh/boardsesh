import { noteBleScanStarted, releaseBleScan } from './ble-scan-slot';
import { claimQuantumPhysicalOwnership, type QuantumPhysicalOwnership } from './quantum-physical-ownership';

export type QuantumScanOwnership = Omit<QuantumPhysicalOwnership, 'waitForCleanup' | 'cleanup'> & {
  /** Stop this connect's scan, unless another scan has taken the radio since. */
  stop(): void;
};

/**
 * Take ble-plx's one scan for a Quantum connect, as the Android board connect
 * does. A scan nobody asked for (app open, the board picker) ends first:
 * without the slot its 15 s timer would stop the connect's scan instead.
 */
export function claimQuantumScan(
  manager: { stopDeviceScan: () => unknown },
  onSuperseded: () => void,
): QuantumScanOwnership {
  const ownership = claimQuantumPhysicalOwnership(manager, 'scan', onSuperseded);
  const slotToken = Symbol('quantum-connect-scan');
  noteBleScanStarted(slotToken);
  return {
    isCurrent: () => ownership.isCurrent(),
    detachSupersededListener: () => ownership.detachSupersededListener(),
    stop: () => {
      if (releaseBleScan(slotToken)) {
        void manager.stopDeviceScan();
      }
    },
  };
}
