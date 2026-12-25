// React binding for the one wall-driver rule (lib/session-timer/driver-rule.ts).
// Reads crew membership and wall ownership, and hands back a value that only
// changes when the answer does.

import { useMemo } from 'react';
import { useSetting } from '../settings';
import { useIsCrewSession } from '../providers/queue-provider';
import { useBoardConnectionState } from '../components/ble/use-board-connection-state';
import { deriveSessionTimerDriver, type SessionTimerDriver } from '../lib/session-timer/driver-rule';

// Only the Rogue provider needs to resolve the virtual holder's identity.
// Keep the queue scheduler and rest-timer UI independent of that lookup.
export function useSessionTimerDriver(confirmedWallDeviceHold = false): SessionTimerDriver {
  const isCrewSession = useIsCrewSession();
  const [personal] = useSetting('restTimerPersonal');
  const boardConnection = useBoardConnectionState();
  const { inAppBoardConnection, holderDisplayName } = boardConnection;
  const localConnected = boardConnection.localConnected;

  return useMemo(
    () =>
      deriveSessionTimerDriver({
        isCrewSession,
        personal,
        inAppBoardConnection,
        localBleConnected: localConnected,
        confirmedWallDeviceHold,
        holderDisplayName,
      }),
    [isCrewSession, personal, inAppBoardConnection, localConnected, confirmedWallDeviceHold, holderDisplayName],
  );
}
