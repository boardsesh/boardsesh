import type { ReactNode } from 'react';
import { useQuantumBluetoothSelection } from './use-quantum-bluetooth-selection';
import { BluetoothProvider } from './bluetooth-provider';
import { QuantumBluetoothProvider } from './quantum-bluetooth-provider';
import { useActiveBoard } from '../lib/graphql/use-active-board';
import { CompBoardHoldRuntime } from '../components/comp-climber/CompBoardHoldRuntime';
import { CompSheetHost } from '../components/comp-climber/CompSheetHost';

/**
 * Web twin of the native BluetoothProviderWrapper. Web Bluetooth
 * (navigator.bluetooth) drives the same Aurora / MoonBoard LED protocol as native
 * through WebBluetoothAdapter, which Metro selects via adapter-factory.web.ts. We
 * mount the real provider so the lightbulb controls appear on the Expo-web build;
 * on browsers without Web Bluetooth (Safari/Firefox) the shared BLE UI surfaces
 * its "Bluetooth unavailable" state on tap, matching native's powered-off path.
 *
 * The provider is mounted unconditionally for the same reason as native: the
 * board from `useActiveBoard` resolves a tick after mount, and keeping a stable
 * element type at this tree position avoids remounting the whole subtree on the
 * `undefined → board` transition. LiveActivityBridge is iOS-native and omitted.
 */
export function BluetoothProviderWrapper({ children }: { children: ReactNode }) {
  const { data: activeBoard, isBoardSelectionCurrent } = useActiveBoard();
  const quantumSelection = useQuantumBluetoothSelection(activeBoard, isBoardSelectionCurrent);
  const legacyActiveBoard = activeBoard?.boardType === 'quantum' ? undefined : activeBoard;

  return (
    <QuantumBluetoothProvider {...quantumSelection}>
      <BluetoothProvider
        angle={legacyActiveBoard?.angle}
        boardName={legacyActiveBoard?.boardType}
        layoutId={legacyActiveBoard?.layoutId}
        sizeId={legacyActiveBoard?.sizeId}
        setIds={legacyActiveBoard?.setIds}
        boardUuid={legacyActiveBoard?.uuid}
        hasLeds={legacyActiveBoard?.hasLeds}
        litByWallDevice={legacyActiveBoard?.litByWallDevice}
      >
        {/* The comp rule for every lighting path, and the Comp sheet over the tabs (slice 7 of #8916). */}
        <CompBoardHoldRuntime />
        <CompSheetHost />
        {children}
      </BluetoothProvider>
    </QuantumBluetoothProvider>
  );
}
