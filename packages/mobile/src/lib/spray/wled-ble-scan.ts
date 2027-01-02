// The scan half of wled-ble-native.ts: whether this build may look for a WLED
// controller, and the one 5 second look.

import { WLED_BLE_SERVICE_UUID } from '@boardsesh/wled-ble-protocol';
import { LedControllerError } from '@boardsesh/led-controller';
import { androidScanNeedsLocation, readAndroidScanBlock, type AndroidScanBlock } from '../ble/android-scan-access';
import { setBackgroundSafeTimeout } from '../ble/background-safe-timeout';
import { getBleManager } from '../ble/ble-manager';
import { claimBleScan, releaseBleScan } from '../ble/ble-scan-slot';

/** Android won't let this build scan yet, and nothing else went wrong. */
export class WledScanBlockedError extends LedControllerError {
  constructor(readonly block: AndroidScanBlock) {
    super('unavailable');
  }
}
export async function readWledScanBlock(): Promise<AndroidScanBlock | null> {
  return androidScanNeedsLocation() ? readAndroidScanBlock() : null;
}

/** Throws once the operation behind `signal` was given up. */
export function check(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new LedControllerError('cancelled');
  }
}

/** Every WLED controller heard in 5 seconds, as ble-plx device ids. The caller checks that no native work is pending. */
export async function scanForWled(signal: AbortSignal): Promise<string[]> {
  check(signal);
  const token = Symbol('wled-ble-scan');
  if (!claimBleScan(token)) {
    throw new LedControllerError('unavailable');
  }
  const candidates = new Set<string>();
  try {
    return await new Promise<string[]>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        cancelTimeout();
        signal.removeEventListener('abort', abort);
        if (releaseBleScan(token)) {
          void getBleManager().stopDeviceScan();
        }
        if (error) {
          reject(error);
        } else {
          resolve([...candidates]);
        }
      };
      const abort = () => finish(new LedControllerError('cancelled'));
      const cancelTimeout = setBackgroundSafeTimeout(() => finish(), 5000);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) {
        abort();
        return;
      }
      try {
        void getBleManager().startDeviceScan([WLED_BLE_SERVICE_UUID], { allowDuplicates: false }, (error, device) => {
          if (settled) {
            return;
          }
          if (error) {
            finish(new LedControllerError('unavailable'));
            return;
          }
          if (device && candidates.size < 16) {
            candidates.add(device.id);
          }
        });
      } catch {
        finish(new LedControllerError('unavailable'));
      }
    });
  } finally {
    if (releaseBleScan(token)) {
      void getBleManager().stopDeviceScan();
    }
  }
}
