import type { RefObject } from 'react';
import type { BottomSheetMethods } from '@expo/ui/community/bottom-sheet';
import type { DismissAndWaitResult, PresenterGroup } from './sheet-presentation-provider';

/** The imperative shim a wrapper exposes via `forwardRef`. Source-compatible with
 * `@expo/ui` `BottomSheetMethods` for the methods our call sites use, but
 * present/dismiss/close route through the coordinator instead of the native ref. */
export type ManagedSheetHandle = Pick<
  BottomSheetMethods,
  'present' | 'dismiss' | 'close' | 'forceClose' | 'snapToIndex' | 'snapToPosition' | 'expand' | 'collapse'
> & {
  /** The coordinator's id for this sheet: the `parentId` of a sheet mounted inside it. */
  sheetId: string;
  dismissAndWait: () => Promise<DismissAndWaitResult>;
};

/** Await a mounted managed sheet, or succeed immediately when no native
 * surface exists. `aborted` is reserved for a registered host disappearing
 * while its dismissal is already in flight. */
export function dismissManagedSheetAndWait(
  handle: Pick<ManagedSheetHandle, 'dismissAndWait'> | null | undefined,
): Promise<DismissAndWaitResult> {
  return handle ? handle.dismissAndWait() : Promise.resolve({ status: 'dismissed' });
}

export type UseManagedSheetOptions = {
  /** Controlled open state. Pass a boolean to drive the sheet declaratively;
   * leave `undefined` for purely imperative consumers (drive via the returned
   * `handle` / a forwarded ref) — then the prop never fights the ref. */
  open?: boolean;
  group?: PresenterGroup;
  /** Native child sheets use a distinct group and their presenter's managed id. */
  parentId?: string;
  /** The native `@expo/ui` sheet ref the wrapper renders. */
  sheetRef: RefObject<BottomSheetMethods | null>;
  /** Fired when the user closes the sheet themselves (pan-down / backdrop), so
   * the parent can clear the state that drove `open`. Not fired for coordinator-
   * initiated closes (the parent already drove those). */
  onClose?: () => void;
  /** Fired when the coordinator displaced this sheet to present another one in
   * its group. Defaults to `onClose`, which suits a sheet that simply closes; a
   * sheet that must survive displacement (the BLE picker while it searches for
   * the saved board) tells the two apart here. */
  onDisplaced?: () => void;
  /** Fired AFTER the dismiss animation has really settled. */
  onFullyDismissed?: () => void;
};
