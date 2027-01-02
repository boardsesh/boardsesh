import { useSyncExternalStore } from 'react';
import { AppState, type GestureResponderEvent, type NativeEventSubscription } from 'react-native';

// Whether a finger is on Home, or on the Climbs list. What would open or close up above or beside a button waits
// for it to let go.

/** Longer than anybody holds still on Home. The end of a touch can get lost, and nothing may wait for ever. */
export const TOUCH_LOST_AFTER_MS = 5000;

let isDown = false;
let lostTimer: ReturnType<typeof setTimeout> | undefined;
let appChanges: NativeEventSubscription | undefined;
const listeners = new Set<() => void>();

function become(next: boolean) {
  clearTimeout(lostTimer);
  if (next) {
    lostTimer = setTimeout(() => become(false), TOUCH_LOST_AFTER_MS);
    // The app switcher or a call takes the finger, and says nothing to the view under it.
    appChanges ??= AppState.addEventListener('change', () => become(false));
  } else {
    appChanges?.remove();
    appChanges = undefined;
  }
  if (next !== isDown) {
    isDown = next;
    listeners.forEach((listener) => listener());
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The last finger left, or a scroll or another gesture took over. */
const release = ({ nativeEvent }: GestureResponderEvent) => become(nativeEvent.touches.length > 0);

/** For the view around the screen. They only listen, and take no touch from what is in it. */
export const homeTouchHandlers = { onTouchStart: () => become(true), onTouchEnd: release, onTouchCancel: release };

/** True while a finger is down and `matters`. Without that a touch draws nothing again. */
export const useHeldByTouch = (matters: boolean): boolean =>
  useSyncExternalStore(
    subscribe,
    () => matters && isDown,
    () => false,
  );
