import type { ReactNode } from 'react';
import { useQuantumBluetoothSelection } from './use-quantum-bluetooth-selection';
import { BluetoothProvider } from './bluetooth-provider';
import { QuantumBluetoothProvider } from './quantum-bluetooth-provider';
import { useActiveBoard } from '../lib/graphql/use-active-board';
import { CompBoardHoldRuntime } from '../components/comp-climber/CompBoardHoldRuntime';
import { CompSheetHost } from '../components/comp-climber/CompSheetHost';
import { useReachableBoardKeys } from './queue/use-reachable-board-keys';
import { LiveActivityBridge } from '../lib/live-activity/live-activity-bridge';

/**
 * Supplies the active board to BluetoothProvider for the whole navigation
 * subtree.
 *
 * `useActiveBoard` reads the stored board from AsyncStorage asynchronously, so
 * on every cold start `activeBoard` is `undefined` for the first commit and then
 * resolves one tick later. BluetoothProvider is therefore mounted
 * **unconditionally** — all its props are optional and a board connection is
 * user-initiated, so the provider is inert without a board. Swapping the element
 * at this position from a Fragment (no board) to BluetoothProvider (board
 * resolved) would change the element type at a fixed tree position, forcing
 * React to unmount and remount everything below it (the navigation Stack,
 * DeepLinkProvider, ShareTargetProvider, OnboardingGate, the analytics screen
 * tracker, …) once per launch for any returning user. Keeping the provider
 * stable across the `undefined → board` transition avoids that remount storm.
 *
 * The LiveActivityBridge is the only child that genuinely needs a board (it
 * would otherwise trigger Live Activity authorization prompts for a guest), so
 * it alone is gated on `activeBoard`.
 */
export function BluetoothProviderWrapper({ children }: { children: ReactNode }) {
  const { data: activeBoard, isBoardSelectionCurrent } = useActiveBoard();
  // The auto-sender must not treat a climb on the board across the room the same
  // way it treats one on a board in another city. It still refuses to WRITE
  // either — this wall can't draw them — but it may not advance the queue past
  // the first, because the climber navigated there on purpose.
  const reachableBoardKeys = useReachableBoardKeys(activeBoard);
  const quantumSelection = useQuantumBluetoothSelection(activeBoard, isBoardSelectionCurrent);
  const legacyActiveBoard = activeBoard?.boardType === 'quantum' ? undefined : activeBoard;

  return (
    <QuantumBluetoothProvider {...quantumSelection}>
      <BluetoothProvider
        angle={legacyActiveBoard?.angle}
        reachableBoardKeys={reachableBoardKeys}
        boardName={legacyActiveBoard?.boardType}
        layoutId={legacyActiveBoard?.layoutId}
        sizeId={legacyActiveBoard?.sizeId}
        setIds={legacyActiveBoard?.setIds}
        boardUuid={legacyActiveBoard?.uuid}
        boardSerialNumber={legacyActiveBoard?.serialNumber}
        hasLeds={legacyActiveBoard?.hasLeds}
        litByWallDevice={legacyActiveBoard?.litByWallDevice}
      >
        {/* The comp rule for every lighting path, and the Comp sheet over the tabs (slice 7 of #8916). */}
        <CompBoardHoldRuntime />
        <CompSheetHost />
        {legacyActiveBoard ? (
          <LiveActivityBridge
            boardName={legacyActiveBoard.boardType}
            layoutId={legacyActiveBoard.layoutId}
            sizeId={legacyActiveBoard.sizeId}
            setIds={legacyActiveBoard.setIds}
          />
        ) : null}
        {children}
      </BluetoothProvider>
    </QuantumBluetoothProvider>
  );
}
