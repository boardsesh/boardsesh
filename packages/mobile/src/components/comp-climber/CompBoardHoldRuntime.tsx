import { memo, useEffect, useRef } from 'react';
import {
  clearCompBoardHold,
  publishCompBoardHold,
  setCompBoardHoldContext,
  useCompBoardHold,
  useWatchedCompBoards,
} from '../../lib/comps/comp-board-hold';
import { requestCompSheet } from '../../lib/comps/comp-sheet-store';
import { useGymCompsEnabled } from '../../lib/comps/use-gym-comps-enabled';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useOptionalBluetoothContext } from '../../providers/bluetooth-provider';
import {
  useOptionalQuantumBluetoothActions,
  useOptionalQuantumBluetoothState,
} from '../../providers/quantum-bluetooth-context';
import { useCompBoardGate } from '../play-drawer/use-comp-wall-control';

/** One board's comp rule, published for every lighting path to read. */
const CompBoardHoldWatcher = memo(function CompBoardHoldWatcher({ boardUuid }: { boardUuid: string }) {
  const entry = useCompBoardGate(boardUuid);
  useEffect(() => {
    publishCompBoardHold(boardUuid, entry);
  }, [boardUuid, entry]);
  useEffect(() => () => clearCompBoardHold(boardUuid), [boardUuid]);
  return null;
});

/**
 * The comp holds the active board and this phone still holds it: a link (or a
 * wall with no lights) a climber took before the category went live. Its
 * auto-sender would keep writing every climb they move to, so the phone lets
 * go, through the same calls Disconnect and Release the wall make, and the Comp
 * sheet says why. Nothing here touches Bluetooth itself.
 */
function CompBoardHoldRelease() {
  const gate = useCompBoardHold();
  const bluetooth = useOptionalBluetoothContext();
  const quantumState = useOptionalQuantumBluetoothState();
  const quantumActions = useOptionalQuantumBluetoothActions();
  const linked = bluetooth?.isConnected ?? false;
  const wallHeld = bluetooth?.virtualWallHeld ?? false;
  const quantumLinked = quantumState?.status === 'connected';
  const latest = useRef({ bluetooth, quantumActions });
  latest.current = { bluetooth, quantumActions };
  // One sheet per letting go, however many renders the disconnect takes.
  const releasingRef = useRef(false);
  useEffect(() => {
    const holdsSomething = linked || wallHeld || quantumLinked;
    if (gate === null || !holdsSomething) {
      releasingRef.current = false;
      return;
    }
    const { bluetooth: link, quantumActions: quantum } = latest.current;
    if (linked) {
      void link?.disconnect();
    }
    if (wallHeld) {
      link?.releaseVirtualWall();
    }
    if (quantumLinked) {
      void quantum?.disconnect().catch(() => {});
    }
    if (!releasingRef.current) {
      releasingRef.current = true;
      requestCompSheet();
    }
  }, [gate, linked, wallHeld, quantumLinked]);
  return null;
}

/**
 * Works out the comp rule once per watched board (the active board, and any a
 * caller asked for) and lets go of a link the comp holds. Mounted once, beside
 * the Bluetooth provider. Inert with the `gym-comps` flag off.
 */
export function CompBoardHoldRuntime() {
  const enabled = useGymCompsEnabled();
  const { data: activeBoard } = useActiveBoard();
  const activeBoardUuid = activeBoard?.uuid ?? null;
  useEffect(() => {
    setCompBoardHoldContext({ flagEnabled: enabled, activeBoardUuid });
  }, [enabled, activeBoardUuid]);
  useEffect(() => () => setCompBoardHoldContext({ flagEnabled: false, activeBoardUuid: null }), []);
  const boards = useWatchedCompBoards();
  if (!enabled) {
    return null;
  }
  return (
    <>
      {boards.map((boardUuid) => (
        <CompBoardHoldWatcher key={boardUuid} boardUuid={boardUuid} />
      ))}
      <CompBoardHoldRelease />
    </>
  );
}
