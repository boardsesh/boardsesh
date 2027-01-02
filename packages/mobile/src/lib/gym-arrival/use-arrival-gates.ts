// What decides whether the app may listen for boards by itself, read from the
// providers into the decision's own words.

import { useEffect, useRef, useState } from 'react';
import { useIsAppBackgrounded } from '../app-visibility';
import { useBluetoothConnectedStatus } from '../ble/bluetooth-status-store';
import { useOptionalBluetoothContext } from '../../providers/bluetooth-provider';
import { useOptionalQuantumBluetoothState } from '../../providers/quantum-bluetooth-context';
import { useQueueSessionId } from '../../providers/queue-provider';
import { useIsWledBleLinkOpen } from '../spray/wled-ble-link';
import type { ArrivalInputs } from './arrival-decision';

/**
 * The session, as far as anyone can tell. `sessionId` is null for a moment at
 * launch with a session still running, and stays null offline with one stored:
 * `sessionAuthorityReady` is what says there really is none.
 */
export function useArrivalSession(): ArrivalInputs['session'] {
  const { sessionId, sessionAuthorityReady } = useQueueSessionId();
  if (sessionId !== null) {
    return 'active';
  }
  return sessionAuthorityReady === true ? 'none' : 'unsettled';
}

/**
 * This phone's link to a board, over every transport: Bluetooth, Quantum, and a
 * wall held with no board link (`virtualWallHeld`), which is how a spray wall's
 * WLED controller is driven, over Wi-Fi or Bluetooth. `useIsWledBleLinkOpen` adds
 * the WLED links outside a hold: setting the lights up, and letting them go.
 */
export function useArrivalLink(): ArrivalInputs['link'] {
  const isConnected = useBluetoothConnectedStatus();
  const bluetooth = useOptionalBluetoothContext();
  const isConnecting = bluetooth?.loading === true;
  const isWledBleLinkOpen = useIsWledBleLinkOpen();
  const quantumStatus = useOptionalQuantumBluetoothState()?.status;
  if (isConnected || bluetooth?.virtualWallHeld === true || isWledBleLinkOpen) {
    return 'connected';
  }
  return isConnecting || quantumStatus === 'connecting' ? 'connecting' : 'none';
}

/** Counts the times the app was opened: 0 at launch, one more on each return from the background. */
export function useAppOpening(): number {
  const isBackgrounded = useIsAppBackgrounded();
  const [opening, setOpening] = useState(0);
  const wasBackgroundedRef = useRef(isBackgrounded);
  useEffect(() => {
    if (wasBackgroundedRef.current && !isBackgrounded) {
      setOpening((count) => count + 1);
    }
    wasBackgroundedRef.current = isBackgrounded;
  }, [isBackgrounded]);
  return opening;
}
