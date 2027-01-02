import { AppState, Platform } from 'react-native';
import type { Device } from 'react-native-ble-plx';
import {
  WLED_BLE_SERVICE_UUID,
  WLED_BLE_CAPABILITIES_UUID,
  decodeUtf8,
  parseCapabilities,
  openWledBleSession,
  type WledBleSession,
  type WledBleCapabilities,
  type WledBleConnection,
} from '@boardsesh/wled-ble-protocol';
import { LedControllerError, createWledBleDriver } from '@boardsesh/led-controller';
import {
  clearKnownDeviceAddresses,
  findKnownDeviceAddress,
  rememberDeviceAddress,
} from '../ble/known-device-addresses-store';
import { getBleManager } from '../ble/ble-manager';
import { uint8ArrayToBase64 } from '../ble/base64';
import { waitForBlePoweredOn } from '../ble/availability';
import { requestBleRuntimePermissions } from '../ble/use-ble-permissions';
import { setBackgroundSafeTimeout } from '../ble/background-safe-timeout';
import { getCredentialGeneration, subscribeToCredentialChanges } from '../privacy/privacy-cache';
import { subscribeSprayWallLedCacheErased } from './spray-wall-led-cache';
import { noteWledBleLinkOpened } from './wled-ble-link';
import { check, readWledScanBlock, scanForWled, WledScanBlockedError } from './wled-ble-scan';

// IDs are phone-specific. This cache goes with the app's time on screen; on
// Android the address also stays on the phone (known-device-addresses-store.ts)
// until sign-out or until the wall's lights are forgotten, for a build that may
// not scan for the controller again.
const remembered = new Map<string, string>();
const active = new Set<AbortController>();
// Caller deadlines bound the UI wait, not native radio work. Keep late SDK
// operations quarantined so their cleanup cannot disconnect a newer session.
const pendingNative = new Set<symbol>();
const pendingDisconnects = new Map<string, Promise<unknown>>();
function trackNative<Result>(start: () => Promise<Result>): Promise<Result> {
  const token = Symbol('wled-native-operation');
  pendingNative.add(token);
  return Promise.resolve()
    .then(start)
    .finally(() => {
      pendingNative.delete(token);
    });
}
function retire(): void {
  remembered.clear();
  for (const controller of active) {
    controller.abort();
  }
}
subscribeToCredentialChanges(retire);
subscribeSprayWallLedCacheErased(() => {
  retire();
  void clearKnownDeviceAddresses('wled');
});
AppState.addEventListener('change', (state) => {
  if (state === 'background') {
    retire();
  }
});

function bytesFromBase64(encoded: string | null): Uint8Array {
  if (!encoded) {
    throw new LedControllerError('not-wled');
  }
  return Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
}
function bounded<Result>(operation: Promise<Result>, signal: AbortSignal, timeoutMs = 10000): Promise<Result> {
  return new Promise((resolve, reject) => {
    const abort = () => finish(new LedControllerError('cancelled'));
    let done = false;
    const cancelTimeout = setBackgroundSafeTimeout(() => finish(new LedControllerError('timeout')), timeoutMs);
    function finish(error?: Error, result?: Result) {
      if (done) {
        return;
      }
      done = true;
      cancelTimeout();
      signal.removeEventListener('abort', abort);
      if (error) {
        reject(error);
      } else {
        resolve(result!);
      }
    }
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
    }
    operation.then(
      (result) => finish(undefined, result),
      (error: unknown) => finish(error instanceof Error ? error : new LedControllerError('unavailable')),
    );
  });
}
async function disconnectDevice(deviceId: string): Promise<void> {
  const controller = new AbortController();
  let disconnecting = pendingDisconnects.get(deviceId);
  if (!disconnecting) {
    disconnecting = trackNative(() => getBleManager().cancelDeviceConnection(deviceId));
    pendingDisconnects.set(deviceId, disconnecting);
    const forget = () => {
      if (pendingDisconnects.get(deviceId) === disconnecting) {
        pendingDisconnects.delete(deviceId);
      }
    };
    void disconnecting.then(forget, forget);
  }
  try {
    await bounded(disconnecting, controller.signal, 1800);
  } catch {
    // The caller can finish after 1.8 seconds, but pendingNative still excludes
    // every new operation until this actual native cancellation has settled.
  }
}
function operationController(signal?: AbortSignal) {
  // Discovery must not connect to or disconnect a peripheral an active write owns.
  if (active.size > 0 || pendingNative.size > 0) {
    throw new LedControllerError('unavailable');
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) {
    abort();
  }
  active.add(controller);
  const noteLinkClosed = noteWledBleLinkOpened();
  return {
    controller,
    release: () => {
      active.delete(controller);
      noteLinkClosed();
      signal?.removeEventListener('abort', abort);
    },
  };
}
async function permitted(signal: AbortSignal) {
  if (Platform.OS === 'web' || AppState.currentState === 'background') {
    throw new LedControllerError('unavailable');
  }
  check(signal);
  if (!(await requestBleRuntimePermissions())) {
    throw new LedControllerError('unavailable');
  }
  check(signal);
  if (!(await waitForBlePoweredOn())) {
    throw new LedControllerError('unavailable');
  }
  check(signal);
}
function scanWhenIdle(signal: AbortSignal): Promise<string[]> {
  if (pendingNative.size > 0) {
    throw new LedControllerError('unavailable');
  }
  return scanForWled(signal);
}
async function open(
  deviceId: string,
  signal: AbortSignal,
): Promise<{ device: Device; capabilities: WledBleCapabilities }> {
  check(signal);
  if (pendingNative.size > 0) {
    throw new LedControllerError('unavailable');
  }
  let abandoned = false;
  const abort = () => {
    abandoned = true;
    void disconnectDevice(deviceId);
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    const connecting = trackNative(() =>
      getBleManager()
        .connectToDevice(deviceId, { timeout: 8000 })
        .then(async (connected) => {
          // Schedule late cleanup before releasing the native-operation token.
          // This covers caller cancellation AND the bounded connect deadline.
          if (signal.aborted || abandoned) {
            await disconnectDevice(deviceId);
          }
          return connected;
        }),
    );
    let device = await bounded(connecting, signal);
    check(signal);
    device = await bounded(
      trackNative(() => device.discoverAllServicesAndCharacteristics()),
      signal,
    );
    check(signal);
    if (Platform.OS === 'android') {
      try {
        device = await bounded(
          trackNative(() => device.requestMTU(185)),
          signal,
          2000,
        );
      } catch {
        check(signal);
      }
    }
    const characteristic = await bounded(
      trackNative(() => device.readCharacteristicForService(WLED_BLE_SERVICE_UUID, WLED_BLE_CAPABILITIES_UUID)),
      signal,
    );
    check(signal);
    const capabilities = parseCapabilities(JSON.parse(decodeUtf8(bytesFromBase64(characteristic.value))));
    return { device, capabilities };
  } catch (error) {
    abandoned = true;
    await disconnectDevice(deviceId);
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

function rememberController(controllerId: string, deviceId: string): void {
  remembered.set(controllerId, deviceId);
  void rememberDeviceAddress({ kind: 'wled', deviceId, key: controllerId });
}

/**
 * Owner selection probes capabilities only: it never writes lighting state.
 * `pickedDeviceId` is the one the owner chose in Android's own list, probed
 * with no scan.
 */
export async function discoverWledBluetooth(
  signal?: AbortSignal,
  pickedDeviceId?: string,
): Promise<WledBleCapabilities[]> {
  const { controller, release } = operationController(signal);
  const generation = getCredentialGeneration();
  try {
    await permitted(controller.signal);
    const block = pickedDeviceId ? null : await readWledScanBlock();
    if (block) {
      throw new WledScanBlockedError(block);
    }
    const candidates = pickedDeviceId ? [pickedDeviceId] : await scanWhenIdle(controller.signal);
    const controllers = new Map<string, WledBleCapabilities>();
    for (const deviceId of candidates) {
      check(controller.signal);
      if (pendingNative.size > 0) {
        throw new LedControllerError('unavailable');
      }
      try {
        const opened = await open(deviceId, controller.signal);
        check(controller.signal);
        if (getCredentialGeneration() !== generation) {
          throw new LedControllerError('cancelled');
        }
        rememberController(opened.capabilities.controllerId, deviceId);
        controllers.set(opened.capabilities.controllerId, opened.capabilities);
      } catch {
        check(controller.signal);
      } finally {
        await disconnectDevice(deviceId);
      }
    }
    return [...controllers.values()];
  } finally {
    release();
  }
}

function sessionError(error: unknown): unknown {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return error;
  }
  const code = error.code;
  if (code === 'cancelled' || code === 'disconnected' || code === 'fragment-timeout') {
    return new LedControllerError('cancelled');
  }
  if (code === 'timeout') {
    return new LedControllerError('timeout');
  }
  return error;
}

async function connect(controllerId: string, signal?: AbortSignal): Promise<WledBleConnection> {
  const { controller, release } = operationController(signal);
  const generation = getCredentialGeneration();
  let device: Device | null = null;
  let session: WledBleSession | undefined;
  let closing: Promise<void> | undefined;
  const onAbort = () => {
    if (session) {
      void session.disconnect().catch(() => undefined);
    } else if (device) {
      void disconnectDevice(device.id);
    }
  };
  controller.signal.addEventListener('abort', onAbort, { once: true });
  function close(): Promise<void> {
    if (closing) {
      return closing;
    }
    closing = Promise.resolve().then(async () => {
      controller.abort();
      controller.signal.removeEventListener('abort', onAbort);
      try {
        if (session) {
          await session.disconnect();
        } else if (device) {
          await disconnectDevice(device.id);
        }
      } finally {
        release();
      }
    });
    return closing;
  }
  try {
    await permitted(controller.signal);
    const block = await readWledScanBlock();
    const cached =
      remembered.get(controllerId) ??
      (block ? (await findKnownDeviceAddress('wled', ({ key }) => key === controllerId))?.deviceId : undefined);
    check(controller.signal);
    let opened: Awaited<ReturnType<typeof open>> | null = null;
    if (cached) {
      try {
        const candidate = await open(cached, controller.signal);
        if (candidate.capabilities.controllerId === controllerId) {
          opened = candidate;
        } else {
          await disconnectDevice(cached);
        }
      } catch {
        check(controller.signal);
      }
      if (!opened) {
        remembered.delete(controllerId);
      }
    }
    // Lighting a climb never asks for anything: with no scan allowed, the
    // controller is simply not reachable.
    if (!opened && !block) {
      for (const deviceId of await scanWhenIdle(controller.signal)) {
        check(controller.signal);
        if (pendingNative.size > 0) {
          throw new LedControllerError('unavailable');
        }
        try {
          const candidate = await open(deviceId, controller.signal);
          if (candidate.capabilities.controllerId === controllerId) {
            opened = candidate;
            break;
          }
        } catch {
          check(controller.signal);
        }
        await disconnectDevice(deviceId);
      }
    }
    if (!opened) {
      throw new LedControllerError('unavailable');
    }
    device = opened.device;
    check(controller.signal);
    if (getCredentialGeneration() !== generation) {
      throw new LedControllerError('cancelled');
    }
    rememberController(controllerId, device.id);
    const connectedDevice = device;
    const capabilities = opened.capabilities;
    session = await openWledBleSession(
      {
        deviceId: connectedDevice.id,
        deviceName: connectedDevice.name ?? undefined,
        maxWriteBytes: Math.max(20, Math.min(512, (connectedDevice.mtu || 23) - 3)),
        async getCharacteristic(target) {
          return {
            writeWithResponse: true,
            writeWithoutResponse: false,
            async write(bytes, _mode, requestSignal) {
              if (requestSignal?.aborted) {
                throw new LedControllerError('cancelled');
              }
              await trackNative(() =>
                connectedDevice.writeCharacteristicWithResponseForService(
                  target.serviceUuid,
                  target.characteristicUuid,
                  uint8ArrayToBase64(bytes),
                ),
              );
            },
            async read(requestSignal) {
              if (requestSignal?.aborted) {
                throw new LedControllerError('cancelled');
              }
              const characteristic = await trackNative(() =>
                connectedDevice.readCharacteristicForService(target.serviceUuid, target.characteristicUuid),
              );
              return bytesFromBase64(characteristic.value);
            },
            async subscribe(listener, onError, requestSignal) {
              if (requestSignal?.aborted) {
                throw new LedControllerError('cancelled');
              }
              // ble-plx returns a cancellation handle, not a CCCD-ready promise.
              // Preserve native operation ordering; real-device notification setup
              // remains a QA requirement (see the WLED package README).
              const subscription = connectedDevice.monitorCharacteristicForService(
                target.serviceUuid,
                target.characteristicUuid,
                (error, characteristic) => {
                  if (error) {
                    onError(new LedControllerError('cancelled'));
                    return;
                  }
                  try {
                    listener(bytesFromBase64(characteristic?.value ?? null));
                  } catch {
                    onError(new LedControllerError('cancelled'));
                  }
                },
              );
              return () => subscription.remove();
            },
          };
        },
        onDisconnect(listener) {
          const subscription = getBleManager().onDeviceDisconnected(connectedDevice.id, () =>
            listener(new LedControllerError('cancelled')),
          );
          return () => subscription.remove();
        },
        disconnect: () => disconnectDevice(connectedDevice.id),
      },
      capabilities,
      {
        expectedControllerId: controllerId,
        signal: controller.signal,
        scheduler: { now: () => Date.now(), setTimeout: setBackgroundSafeTimeout },
      },
    );
    check(controller.signal);
    const activeSession = session;
    return {
      capabilities,
      disconnect: close,
      async request(op, state, requestSignal) {
        check(controller.signal);
        try {
          return await activeSession.request(op, state, requestSignal);
        } catch (error) {
          throw sessionError(error);
        }
      },
    };
  } catch (error) {
    await close();
    throw sessionError(error);
  }
}
export const nativeWledBleDriver = createWledBleDriver({ connect });
