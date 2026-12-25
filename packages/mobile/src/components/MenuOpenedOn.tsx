import { useMemo, type ReactElement } from 'react';
import { GestureDetector, GestureStateManager, useManualGesture } from 'react-native-gesture-handler';
import type { GestureTouchEvent } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';

/** The `menuKey` of the anchor a finger was last put on, until a row is picked. One menu is open at a time. */
let openedOn: string | undefined;

const setOpenedOn = (menuKey: string) => {
  openedOn = menuKey;
};

/**
 * Whether a row picked now is of a menu that was opened on something else. VoiceOver opens a menu without a
 * touch, and then nothing is known, so the pick counts.
 */
export function isPickedTooLate(menuKey: string): boolean {
  const isTooLate = openedOn !== undefined && openedOn !== menuKey;
  openedOn = undefined;
  return isTooLate;
}

/**
 * Around an iOS menu's anchor: remembers what it stood on when a finger opened it.
 *
 * SwiftUI's `Menu` doesn't say that it opens, UIKit leaves an open menu up when its anchor goes, and Fabric
 * gives a row's native button to the next row that is drawn. So a tap on an old row can arrive at a new one.
 * React Native's own touch events never see a touch on a SwiftUI control; a gesture recognizer does. It never
 * activates, so the menu gets the touch as before.
 */
export function MenuOpenedOn({ menuKey, children }: { menuKey: string; children: ReactElement }) {
  const config = useMemo(
    () => ({
      onTouchesDown: () => {
        'worklet';
        runOnJS(setOpenedOn)(menuKey);
      },
      onTouchesUp: (event: GestureTouchEvent) => {
        'worklet';
        GestureStateManager.fail(event.handlerTag);
      },
      onTouchesCancel: (event: GestureTouchEvent) => {
        'worklet';
        GestureStateManager.fail(event.handlerTag);
      },
    }),
    [menuKey],
  );
  return <GestureDetector gesture={useManualGesture(config)}>{children}</GestureDetector>;
}
