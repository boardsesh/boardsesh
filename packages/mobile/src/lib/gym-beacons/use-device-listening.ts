// Listens for the Bluetooth devices around a phone, for a gym's setup screen (docs/product/gym-beacons.md).
//
// Not `useBoardScan`: that one keeps boards only, reports what it heard and stops refreshing a signal once it has a
// board. Here the names must stay on the phone until staff pick one, so nothing is tracked. ble-plx runs one scan at a
// time; this one takes that slot as every other scan does (ble-scan-slot.ts).

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { waitForBlePoweredOn } from '../ble/availability';
import { getBleManager } from '../ble/ble-manager';
import { claimBleScan, releaseBleScan } from '../ble/ble-scan-slot';
import { readBluetoothUnavailableReason } from '../ble/bluetooth-unavailable';
import { HIGH_POWER_BOARD_SCAN_OPTIONS } from '../ble/scan-options';
import { requestBleRuntimePermissionStatus } from '../ble/use-ble-permissions';
import { HeardDevices, type HeardDevice } from './heard-devices';

/** Long enough for a beacon that sends every few seconds to save its battery. */
export const LISTENING_MS = 30_000;
/** How often the list is drawn again. Packets come in far faster. */
export const REDRAW_MS = 500;

/** `denied`: Android asks again next time. `blocked`: only the Settings app can change it. */
export type ListeningBlock = 'blocked' | 'denied' | 'off' | 'busy';

/** `over`: it listened the whole time. `stopped`: it didn't, so nothing can be called missing. What was heard stays. */
export type ListeningStatus = 'idle' | 'listening' | 'over' | 'stopped' | ListeningBlock;

export type DeviceListening = {
  status: ListeningStatus;
  /** Strongest first. */
  heard: readonly HeardDevice[];
  /** Starts over with nothing heard. Asks for Bluetooth when that has not been answered yet. */
  listen: () => void;
  stop: () => void;
};

const NOTHING: readonly HeardDevice[] = [];

/** What is in the way of a scan. Null when nothing is. */
async function listeningBlock(): Promise<Exclude<ListeningBlock, 'busy'> | null> {
  const permission = await requestBleRuntimePermissionStatus();
  if (permission === 'blocked' || permission === 'denied') {
    return permission;
  }
  if (permission === 'granted' && (await waitForBlePoweredOn())) {
    return null;
  }
  // iOS says no here, and not when it is asked for the permission.
  return (await readBluetoothUnavailableReason()) === 'unauthorized' ? 'blocked' : 'off';
}

/**
 * Android's permission dialog puts the app in the background, and its answer can come before the app is back. Going to
 * the background ends a scan, so none may start there.
 */
const inForeground = (): Promise<void> =>
  AppState.currentState === 'background'
    ? new Promise((resolve) => {
        const subscription = AppState.addEventListener('change', (state) => {
          if (state !== 'background') {
            subscription.remove();
            resolve();
          }
        });
      })
    : Promise.resolve();

export function useDeviceListening(): DeviceListening {
  const [status, setStatus] = useState<ListeningStatus>('idle');
  const [heard, setHeard] = useState<readonly HeardDevice[]>(NOTHING);
  /** Ends the listening that is going on. */
  const end = useRef<((as: ListeningStatus | null) => void) | null>(null);
  /** Ends it only when it has come as far as a scan. */
  const endScan = useRef<(() => void) | null>(null);

  const listen = useCallback(() => {
    end.current?.(null);
    const token = Symbol('gym-device-listening');
    const devices = new HeardDevices();
    let isOver = false;
    let isScanning = false;
    let redraw: ReturnType<typeof setInterval> | undefined;
    let timeUp: ReturnType<typeof setTimeout> | undefined;

    const finish = (as: ListeningStatus | null) => {
      if (isOver) {
        return;
      }
      isOver = true;
      clearInterval(redraw);
      clearTimeout(timeUp);
      if (isScanning && releaseBleScan(token)) {
        void getBleManager().stopDeviceScan();
      }
      if (end.current === finish) {
        end.current = null;
        endScan.current = null;
      }
      if (as !== null) {
        if (isScanning) {
          setHeard(devices.list());
        }
        setStatus(as);
      }
    };
    end.current = finish;
    setHeard(NOTHING);
    setStatus('listening');

    void (async () => {
      const block = await listeningBlock().catch(() => 'off' as const);
      if (isOver) {
        return;
      }
      if (block) {
        finish(block);
        return;
      }
      await inForeground();
      if (isOver) {
        return;
      }
      // A scan nobody asked for gives way. One that somebody did ask for, such as a connect, is left alone.
      if (!claimBleScan(token)) {
        finish('busy');
        return;
      }
      isScanning = true;
      endScan.current = () => finish('stopped');
      redraw = setInterval(() => setHeard(devices.list()), REDRAW_MS);
      timeUp = setTimeout(() => finish('over'), LISTENING_MS);
      void getBleManager().startDeviceScan(null, HIGH_POWER_BOARD_SCAN_OPTIONS, (error, device) => {
        if (isOver) {
          return;
        }
        if (error) {
          // Bluetooth was switched off or taken away.
          void listeningBlock()
            .catch(() => 'off' as const)
            .then((reason) => finish(reason ?? 'stopped'));
          return;
        }
        if (device) {
          devices.add(device);
        }
      });
    })();
  }, []);

  const stop = useCallback(() => end.current?.('stopped'), []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        endScan.current?.();
      }
    });
    return () => {
      subscription.remove();
      end.current?.(null);
    };
  }, []);

  return { status, heard, listen, stop };
}
