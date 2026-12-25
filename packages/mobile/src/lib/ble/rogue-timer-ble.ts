import { Platform } from 'react-native';
import { type Device, type Characteristic } from 'react-native-ble-plx';
import {
  ROGUE_TIMER_SERVICE_UUID,
  ROGUE_TIMER_CHARACTERISTIC_UUID,
  ROGUE_TIMER_ADVERTISED_SERVICE_UUID,
  buildRogueTimerFrame,
  isRogueEchoDeviceName,
  detectRogueDeviceType,
  type RogueTimerCommandCode,
} from '@boardsesh/ble-protocol/rogue-timer';
import { SCAN_TIMEOUT_MS } from '@boardsesh/ble-protocol/scan-constants';
import { bounded, raceAbort, throwIfAborted } from '@boardsesh/ble-protocol/transport';
import { claimQuantumPhysicalOwnership } from './quantum-physical-ownership';
import { getBleManager } from './ble-manager';
import { claimBleScan, releaseBleScan } from './ble-scan-slot';
import { uint8ArrayToBase64 } from './base64';
import { waitForBlePoweredOn } from './availability';
import { requestBleRuntimePermissions } from './use-ble-permissions';
import type { DiscoveredDevice } from './types';

// Purpose-built controller for the Rogue Fitness workout timer (Home Timer 2.0
// / Echo Gym Timer 2.0). Reuses the app's shared `getBleManager()` singleton and
// mirrors the board adapter's connect/write mechanics, but is deliberately NOT
// the board-centric `BluetoothAdapter` — the timer is a fire-and-forget
// key-code peripheral, so this is a small write-only driver. The pure protocol
// (frames, UUIDs, name matching) lives in `@boardsesh/ble-protocol/rogue-timer`.
//
// Write-only by design: the `ffe1` characteristic can notify status echoes, but
// we never subscribe — driving the timer needs no ACK (spec §5/§7/§8).

// Connect timeout mirrors the board adapter's 12s window (a timer that's
// powered off or out of range shouldn't hang the caller indefinitely).
const CONNECTION_TIMEOUT_MS = 12_000;
// How long `connectByName` scans for the stored timer before giving up. Short
// enough to surface a missing timer quickly; the timer advertises within a
// second or two when it's on.
const CONNECT_BY_NAME_SCAN_TIMEOUT_MS = 10_000;
// Android needs MTU negotiation + a high-priority connection settled before the
// first write; a short settle delay mirrors the board adapter's ordering.
const ANDROID_SETTLE_DELAY_MS = 200;
// ATT MTU requested on Android. The frames are 4 bytes, so the default 23 is
// plenty — but requesting the board adapter's 517 up front keeps the negotiated
// link consistent and costs nothing for a peripheral that ignores it.
const REQUESTED_ATT_MTU = 517;
// react-native-ble-plx connection priority: 1 = High (low-latency), matching
// the board adapter's request for snappy button presses.
const CONNECTION_PRIORITY_HIGH = 1;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Find the Rogue timer's write characteristic (`ffe1` on service `ffe0`),
 * case-insensitively. Returns undefined when the service is absent —
 * react-native-ble-plx throws for a missing service — so the caller can fail
 * with a clear message instead of an opaque throw. Mirrors the board adapter's
 * `findWriteCharacteristic`.
 */
async function findTimerCharacteristic(device: Device): Promise<Characteristic | undefined> {
  try {
    const characteristics = await device.characteristicsForService(ROGUE_TIMER_SERVICE_UUID);
    return characteristics.find(
      (characteristic) => characteristic.uuid.toLowerCase() === ROGUE_TIMER_CHARACTERISTIC_UUID.toLowerCase(),
    );
  } catch {
    return undefined;
  }
}

export type RogueTimerConnection = {
  deviceId: string;
  deviceName?: string;
};

// A scan candidate we're willing to treat as a drivable timer: a Rogue/Echo
// device (spec §3 name match) that classifies as a timer, not Echo cardio
// (rower/bike/skier), which share the `echo` name but speak a different
// protocol. The FFE0 service filter already excludes most cardio, but the name
// gate is the belt-and-braces so a stray FFE0-advertising Echo unit can't be
// listed or connected as a timer.
function isDrivableTimer(name: string | null | undefined): boolean {
  return isRogueEchoDeviceName(name) && detectRogueDeviceType(name) === 'timer';
}

export class RogueTimerController {
  private connectedDevice: Device | null = null;
  private writeCharacteristic: Characteristic | null = null;
  // Internal subscription that clears cached refs on an unsolicited drop, so a
  // stale characteristic can never be written after the link is gone.
  private disconnectSubscription: { remove: () => void } | null = null;
  private connectedDeviceName: string | undefined;
  private attempt: AbortController | null = null;
  private releaseLink?: () => Promise<void>;
  // The pairing sheet and the reconnect scan own separate scan tokens.
  private scanActive = false;
  private readonly scanToken = Symbol('rogue-timer-scan');

  /**
   * Start a service-filtered scan for Rogue timers. Keeps a de-duped list (by
   * deviceId) of candidates whose advertised name passes `isRogueEchoDeviceName`,
   * pushing the growing list to `onUpdate` as devices arrive. Self-stops after
   * `SCAN_TIMEOUT_MS` (firing `onScanStopped`). Returns a stop function that
   * halts the scan immediately.
   *
   * Gating (permissions + radio powered-on) is async, so the scan starts on a
   * later tick; the returned stop function is safe to call before then — it
   * flags the scan as cancelled so it never starts.
   *
   * Known contention: `getBleManager()` is a shared singleton and react-native-ble-plx
   * allows only one scan at a time — a `connectByName` (runtime reconnect) scan
   * started while this pairing scan is open would replace it. In practice the two
   * don't overlap (pairing runs on the board-edit screen; reconnect runs on the
   * play screen with the board LED already connected), so this is left un-serialized.
   */
  scanForTimers(onUpdate: (devices: DiscoveredDevice[]) => void, onScanStopped?: () => void): () => void {
    const devices = new Map<string, DiscoveredDevice>();
    let stopped = false;
    let scanStarted = false;
    let scanTimeoutId: ReturnType<typeof setTimeout> | undefined;

    const stopScan = () => {
      if (stopped) {
        return;
      }
      stopped = true;
      this.scanActive = false;
      if (scanTimeoutId) {
        clearTimeout(scanTimeoutId);
      }
      // A sheet closed before the gating finished has no scan to stop, and
      // reaching for the ble-plx manager here would create it, which on iOS
      // asks for Bluetooth (see ble-manager.ts).
      if (scanStarted && releaseBleScan(this.scanToken)) {
        void getBleManager().stopDeviceScan();
      }
    };

    void (async () => {
      // Android needs runtime BLE permissions; iOS prompts on first scan.
      const permitted = await requestBleRuntimePermissions();
      if (!permitted || stopped) {
        return;
      }
      const poweredOn = await waitForBlePoweredOn();
      if (!poweredOn || stopped) {
        return;
      }

      if (!claimBleScan(this.scanToken)) {
        stopScan();
        onScanStopped?.();
        return;
      }
      this.scanActive = true;
      scanStarted = true;
      void getBleManager().startDeviceScan([ROGUE_TIMER_ADVERTISED_SERVICE_UUID], null, (scanError, scannedDevice) => {
        if (scanError) {
          stopScan();
          return;
        }
        if (!scannedDevice) {
          return;
        }

        const deviceName = scannedDevice.localName ?? scannedDevice.name ?? undefined;
        // The service filter narrows to FFE0 advertisers; the name check keeps
        // only genuine Rogue/Echo *timers* off that (shared, generic HM-10) UUID
        // — Echo cardio equipment is excluded.
        if (!isDrivableTimer(deviceName)) {
          return;
        }

        const device: DiscoveredDevice = {
          deviceId: scannedDevice.id,
          name: deviceName,
          rssi: scannedDevice.rssi ?? -100,
        };
        const existing = devices.get(device.deviceId);
        // Upsert; only push when the list actually changes (new device or a
        // refreshed RSSI) so the picker isn't re-rendered on every duplicate.
        if (!existing || existing.rssi !== device.rssi || existing.name !== device.name) {
          devices.set(device.deviceId, device);
          onUpdate([...devices.values()]);
        }
      });

      scanTimeoutId = setTimeout(() => {
        stopScan();
        onScanStopped?.();
      }, SCAN_TIMEOUT_MS);
    })();

    return stopScan;
  }

  /**
   * Connect to a timer by its BLE peripheral id, negotiate the link, discover
   * services, and cache the `ffe1` write characteristic. On Android the MTU and
   * high-priority connection are settled before the first write (iOS handles
   * both automatically; the calls are safe no-ops there). Mirrors the board
   * adapter's connect flow.
   */
  async connectById(deviceId: string): Promise<RogueTimerConnection> {
    const closing = this.disconnect();
    this.attempt = new AbortController();
    const { signal } = this.attempt;
    await raceAbort(closing, signal);
    throwIfAborted(signal);

    const manager = getBleManager();
    const owner = claimQuantumPhysicalOwnership(manager, `device:${deviceId}`, () => void this.disconnect());
    const cancel = () => owner.cleanup(() => manager.cancelDeviceConnection(deviceId));
    this.releaseLink = () => {
      owner.detachSupersededListener();
      return cancel();
    };
    try {
      await raceAbort(owner.waitForCleanup(), signal);
      throwIfAborted(signal);
      // On Android the native connect can start after cancellation. Close a
      // late link only if another attempt hasn't taken over the same timer.
      const pending = manager.connectToDevice(deviceId).then((device) => {
        if (signal.aborted) {
          void cancel();
        }
        return device;
      });
      const connected = await bounded(pending, signal, CONNECTION_TIMEOUT_MS);
      throwIfAborted(signal);
      if (Platform.OS === 'android') {
        // Negotiation and priority are optional hints for four-byte frames.
        await raceAbort(
          connected.requestMTU(REQUESTED_ATT_MTU).catch(() => {}),
          signal,
        );
        throwIfAborted(signal);
        await raceAbort(
          connected.requestConnectionPriority(CONNECTION_PRIORITY_HIGH).catch(() => {}),
          signal,
        );
        throwIfAborted(signal);
        await raceAbort(delay(ANDROID_SETTLE_DELAY_MS), signal);
        throwIfAborted(signal);
      }

      const deviceWithServices = await raceAbort(connected.discoverAllServicesAndCharacteristics(), signal);
      throwIfAborted(signal);
      const writeCharacteristic = await raceAbort(findTimerCharacteristic(deviceWithServices), signal);
      throwIfAborted(signal);
      if (!writeCharacteristic) {
        throw new Error('Rogue timer write characteristic (ffe1) not found');
      }

      this.connectedDevice = deviceWithServices;
      this.writeCharacteristic = writeCharacteristic;
      this.connectedDeviceName = deviceWithServices.localName ?? deviceWithServices.name ?? undefined;

      // Clear cached refs on an unsolicited drop so `pressButton` can't write a
      // dead characteristic. External listeners subscribe separately via
      // `onDisconnect`.
      this.disconnectSubscription = manager.onDeviceDisconnected(deviceId, () => {
        if (signal.aborted) {
          return;
        }
        owner.detachSupersededListener();
        this.releaseLink = undefined;
        this.connectedDevice = null;
        this.writeCharacteristic = null;
        this.connectedDeviceName = undefined;
        this.disconnectSubscription?.remove();
        this.disconnectSubscription = null;
      });

      return { deviceId, deviceName: this.connectedDeviceName };
    } catch (error) {
      if (!signal.aborted) {
        // A timeout must settle even if native cancellation takes longer.
        // The next attempt waits for that cleanup before touching the device.
        void this.disconnect();
      }
      throw error;
    }
  }

  /**
   * Pair by stored name: BLE peripheral ids aren't portable across phones, so a
   * remembered timer is re-found by scanning briefly for its advertised name.
   * Prefers an exact name match, otherwise any Rogue/Echo timer whose name
   * includes the stored string, picking the strongest RSSI, then connects by
   * id. Rejects if nothing matches within the scan window.
   */
  async connectByName(name: string): Promise<RogueTimerConnection> {
    const target = name.trim().toLowerCase();
    const candidates = new Map<string, DiscoveredDevice>();

    void this.disconnect();
    this.attempt = new AbortController();
    const { signal } = this.attempt;
    const permitted = await raceAbort(requestBleRuntimePermissions(), signal);
    throwIfAborted(signal);
    if (!permitted) {
      throw new Error('Bluetooth permission denied');
    }
    const poweredOn = await raceAbort(waitForBlePoweredOn(), signal);
    throwIfAborted(signal);
    if (!poweredOn) {
      throw new Error('Bluetooth is not powered on');
    }

    let scanTimeoutId: ReturnType<typeof setTimeout> | undefined;
    const scanToken = Symbol('rogue-timer-connect');
    const stopScan = () => {
      if (scanTimeoutId != null) {
        clearTimeout(scanTimeoutId);
      }
      if (releaseBleScan(scanToken)) {
        void Promise.resolve(getBleManager().stopDeviceScan()).catch(() => {});
      }
    };
    signal.addEventListener('abort', stopScan, { once: true });
    let found: DiscoveredDevice;
    let resolved = false;
    try {
      const scan = new Promise<DiscoveredDevice>((resolve, reject) => {
        const settleWith = (device: DiscoveredDevice) => {
          if (resolved) {
            return;
          }
          resolved = true;
          resolve(device);
        };

        if (!claimBleScan(scanToken)) {
          reject(new Error('Bluetooth scan is busy'));
          return;
        }
        const started = getBleManager().startDeviceScan(
          [ROGUE_TIMER_ADVERTISED_SERVICE_UUID],
          null,
          (scanError, scannedDevice) => {
            if (signal.aborted || resolved) {
              return;
            }
            if (scanError) {
              reject(new Error(`BLE scan failed: ${scanError.message}`));
              return;
            }
            if (!scannedDevice) {
              return;
            }

            const deviceName = scannedDevice.localName ?? scannedDevice.name ?? undefined;
            if (!isDrivableTimer(deviceName)) {
              return;
            }

            const lowerName = deviceName?.trim().toLowerCase();
            const candidate: DiscoveredDevice = {
              deviceId: scannedDevice.id,
              name: deviceName,
              rssi: scannedDevice.rssi ?? -100,
            };
            candidates.set(candidate.deviceId, candidate);

            // Exact name match is the confident case — take it immediately.
            if (lowerName === target) {
              settleWith(candidate);
            }
          },
        );
        void Promise.resolve(started).catch(reject);

        scanTimeoutId = setTimeout(() => {
          if (resolved) {
            return;
          }
          // No exact match surfaced. Fall back to the strongest-RSSI timer whose
          // name includes the stored string.
          let best: DiscoveredDevice | undefined;
          for (const candidate of candidates.values()) {
            if (!candidate.name?.trim().toLowerCase().includes(target)) {
              continue;
            }
            if (!best || candidate.rssi > best.rssi) {
              best = candidate;
            }
          }
          if (best) {
            settleWith(best);
          } else {
            resolved = true;
            reject(new Error(`No Rogue timer matching "${name}" found within scan window`));
          }
        }, CONNECT_BY_NAME_SCAN_TIMEOUT_MS);
      });
      found = await raceAbort(scan, signal);
    } finally {
      // Release the scan slot before starting the native connection.
      signal.removeEventListener('abort', stopScan);
      stopScan();
    }
    throwIfAborted(signal);
    return this.connectById(found.deviceId);
  }

  /**
   * Send a single remote button press: build the 4-byte frame, base64-encode
   * it, and write to the cached `ffe1` characteristic. Uses
   * write-without-response (the timer is fire-and-forget, spec §5), falling back
   * to write-with-response if the platform rejects the no-response write.
   */
  async pressButton(code: RogueTimerCommandCode): Promise<void> {
    const characteristic = this.writeCharacteristic;
    if (!characteristic) {
      throw new Error('Not connected to a Rogue timer');
    }

    const base64Frame = uint8ArrayToBase64(buildRogueTimerFrame(code));
    try {
      await characteristic.writeWithoutResponse(base64Frame);
    } catch (error) {
      if (this.writeCharacteristic !== characteristic) {
        throw error;
      }
      // Some peripherals/platforms under-report write-without-response support;
      // fall back to the acknowledged write so the press still lands.
      await characteristic.writeWithResponse(base64Frame);
    }
  }

  /** Revoke the attempt synchronously, including any pending scan or native link. */
  async disconnect(): Promise<void> {
    this.attempt?.abort();
    this.attempt = null;
    if (this.scanActive) {
      this.scanActive = false;
      if (releaseBleScan(this.scanToken)) {
        void getBleManager().stopDeviceScan();
      }
    }

    if (this.disconnectSubscription) {
      this.disconnectSubscription.remove();
      this.disconnectSubscription = null;
    }

    const release = this.releaseLink;
    this.releaseLink = undefined;
    this.connectedDevice = null;
    this.writeCharacteristic = null;
    this.connectedDeviceName = undefined;
    await release?.();
  }

  /**
   * Subscribe to unsolicited disconnects of the currently connected timer.
   * Returns an unsubscribe function. No-op (and a no-op unsubscribe) when not
   * connected, since there's no peripheral id to watch.
   */
  onDisconnect(callback: () => void): () => void {
    const device = this.connectedDevice;
    if (!device) {
      return () => {};
    }
    const signal = this.attempt?.signal;
    const subscription = getBleManager().onDeviceDisconnected(device.id, () => {
      if (!signal?.aborted) {
        callback();
      }
    });
    return () => subscription.remove();
  }

  isConnected(): boolean {
    return this.writeCharacteristic != null;
  }

  get deviceName(): string | undefined {
    return this.connectedDeviceName;
  }
}
