// What a picker does for a climber whose Android won't let this build scan yet
// (android-scan-access.ts): ask for location once they tap for it, or open
// Android's own device list. One hook for every picker that looks for a device:
// the board and Quantum sheet, the In range slot, the rest timer and WLED.
//
// The rules:
//   - Nothing is asked until a button is tapped, under the reason why.
//   - A no to location, or a yes to "Approximate" only, opens Android's list
//     right away: the climber came for their board, not for a second question.
//   - Location switched off stops both ways, so that is said first, and read
//     again after a list that heard nothing.
//   - Leaving the picker ends a pick under way: Android 12 may open its list
//     20 s after the tap, over whatever the climber is doing by then.
//   - Coming back to the app reads everything again: the climber may have been
//     to Settings.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { readAndroidScanBlock, requestPreciseAndroidLocation, type AndroidScanBlock } from './android-scan-access';
import { promptEnableAndroidLocationServices } from './android-location-services';
import { canPickFromSystemList, pickFromSystemList, type SystemListTarget } from './android-system-list';
import type { DiscoveredDevice } from './types';

export type ScanAccessInput = {
  target: SystemListTarget;
  /** What kept the scan from starting. */
  block: AndroidScanBlock;
  /** Open Android's list without waiting for a tap. */
  opensSystemList?: boolean;
  /** False when this picker can't do anything with that device, which the panel then says. */
  onPicked: (device: DiscoveredDevice) => boolean | void;
  /** Scanning is allowed now. */
  onAccess: () => void;
};

export type ScanAccess = {
  block: AndroidScanBlock;
  /** Which system screen is up, so its button spins. */
  busy: 'location' | 'system_list' | null;
  /** How Android's list last ended, when that needs words. */
  listOutcome: 'none_found' | 'failed' | 'unknown_device' | null;
  /** They said no, or Android no longer asks: Settings is the other way to allow it. */
  locationRefused: boolean;
  /** False on a phone without Android's list: allowing location is the only way there. */
  hasSystemList: boolean;
  allowLocation: () => void;
  turnOnLocation: () => void;
  openSystemList: () => void;
};

type ScanAccessState = Pick<ScanAccess, 'block' | 'busy' | 'listOutcome' | 'locationRefused'>;

/** `input` null: this picker scans as usual, and nothing here runs. A new object is a new start. */
export function useScanAccess(input: ScanAccessInput | null): ScanAccess | null {
  const [state, setState] = useState<ScanAccessState>({
    block: input?.block ?? 'location_permission',
    busy: null,
    listOutcome: null,
    locationRefused: false,
  });
  // Answers from the system can land after the picker closed or moved on.
  const inputRef = useRef(input);
  const busyRef = useRef(false);
  const systemListRef = useRef<AbortController | null>(null);

  const settle = useCallback((patch: Partial<ScanAccessState>) => {
    busyRef.current = false;
    setState((current) => ({ ...current, busy: null, ...patch }));
  }, []);

  /** Read what Android says now. True when the scan may run, which the picker then starts. */
  const recheck = useCallback(
    async (asked: ScanAccessInput, patch: Partial<ScanAccessState> = {}): Promise<boolean> => {
      const block = await readAndroidScanBlock();
      if (inputRef.current !== asked) {
        return false;
      }
      settle(block ? { ...patch, block } : patch);
      if (!block) {
        asked.onAccess();
      }
      return block === null;
    },
    [settle],
  );

  const begin = useCallback((busy: NonNullable<ScanAccess['busy']>): ScanAccessInput | null => {
    if (busyRef.current || !inputRef.current) {
      return null;
    }
    busyRef.current = true;
    setState((current) => ({ ...current, busy, listOutcome: null }));
    return inputRef.current;
  }, []);

  const openSystemList = useCallback(() => {
    const asked = begin('system_list');
    if (!asked) {
      return;
    }
    const systemList = new AbortController();
    systemListRef.current = systemList;
    void pickFromSystemList(asked.target, systemList.signal).then((result) => {
      if (inputRef.current !== asked) {
        return;
      }
      if (result.status === 'picked') {
        settle({ listOutcome: asked.onPicked(result.device) === false ? 'unknown_device' : null });
        return;
      }
      void recheck(asked, { listOutcome: result.status === 'cancelled' ? null : result.status });
    });
  }, [begin, recheck, settle]);

  const allowLocation = useCallback(() => {
    const asked = begin('location');
    if (!asked) {
      return;
    }
    void requestPreciseAndroidLocation().then(async (precise) => {
      if (inputRef.current !== asked) {
        return;
      }
      if (!precise) {
        setState((current) => ({ ...current, locationRefused: true }));
      }
      if (!precise && canPickFromSystemList()) {
        busyRef.current = false;
        openSystemList();
        return;
      }
      await recheck(asked);
    });
  }, [begin, openSystemList, recheck]);

  const turnOnLocation = useCallback(() => {
    const asked = begin('location');
    if (!asked) {
      return;
    }
    void promptEnableAndroidLocationServices().then(() => recheck(asked));
  }, [begin, recheck]);

  useEffect(() => {
    inputRef.current = input;
    busyRef.current = false;
    if (!input) {
      return;
    }
    setState({ block: input.block, busy: null, listOutcome: null, locationRefused: false });
    if (input.opensSystemList && input.block !== 'location_off' && canPickFromSystemList()) {
      openSystemList();
    }
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && !busyRef.current) {
        void recheck(input);
      }
    });
    return () => {
      inputRef.current = null;
      systemListRef.current?.abort();
      subscription.remove();
    };
  }, [input, openSystemList, recheck]);

  const active = input !== null;
  return useMemo(
    () =>
      active
        ? { ...state, hasSystemList: canPickFromSystemList(), allowLocation, turnOnLocation, openSystemList }
        : null,
    [active, state, allowLocation, turnOnLocation, openSystemList],
  );
}
