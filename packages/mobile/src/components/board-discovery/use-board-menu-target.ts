// The ways into a board's menu that sit on the board itself: a hold, and the
// screen reader's actions. For a Near you card, a picker row and a cover alike.

import { useCallback, useMemo, useRef } from 'react';
import { Platform, type AccessibilityActionEvent, type AccessibilityActionInfo } from 'react-native';
import { hapticLight } from '../../lib/haptics';
import { rowAccessibilityActionsWith } from '../../lib/row-accessibility-actions';
import type { AppMenuHandle } from '../AppMenu.types';
import type { BoardCardMenuRow, BoardCardMenuRows } from './use-board-card-menu-rows';

/** Climb here is the board's own press, so it is no action of its own. */
const isNestedAction = (row: BoardCardMenuRow) => row.action !== 'climb_here' && !row.disabled;

export function useBoardMenuTarget({ rows, runMenuRow }: BoardCardMenuRows, onPress: () => void) {
  const menuRef = useRef<AppMenuHandle | null>(null);
  // iOS: the SwiftUI context menu owns the hold, and `open()` does nothing.
  // Android: the board's own pressable wins the touch, so the menu's wrapper
  // never sees the hold; the board hands it over. The browser's wrapper listens
  // to raw pointer events and needs no help.
  const openMenuFromHold = useCallback(() => {
    hapticLight();
    menuRef.current?.open();
  }, []);

  // The target is `accessible`, so on iOS UIKit treats it as a leaf and
  // VoiceOver never reaches the ⋯. Every menu row is published as a labelled
  // action instead. Android adds `activate`, which a custom action list would
  // otherwise leave without a route to the press.
  const accessibilityActions = useMemo(() => {
    const nested: AccessibilityActionInfo[] = rows
      .filter(isNestedAction)
      .map((row) => ({ name: row.action, label: row.label }));
    return nested.length > 0 ? rowAccessibilityActionsWith(...nested) : undefined;
  }, [rows]);
  const onAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const { actionName } = event.nativeEvent;
      if (actionName === 'activate') {
        onPress();
        return;
      }
      const index = rows.findIndex((row) => row.action === actionName && isNestedAction(row));
      if (index >= 0) {
        runMenuRow(index, 'accessibility');
      }
    },
    [rows, onPress, runMenuRow],
  );
  return {
    menuRef,
    onLongPress: rows.length > 0 && Platform.OS === 'android' ? openMenuFromHold : undefined,
    accessibilityActions,
    onAccessibilityAction,
  };
}
