import { useSyncExternalStore } from 'react';
import type { GestureResponderEvent } from 'react-native';

// Whether a finger is on Home. What would close up above or beside a button waits for it to let go.

let isDown = false;
const listeners = new Set<() => void>();

function become(next: boolean) {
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

/** For the view around Home. They only listen, and take no touch from what is in it. */
export const homeTouchHandlers = { onTouchStart: () => become(true), onTouchEnd: release, onTouchCancel: release };

/** True while a finger is down and `matters`. Without that a touch draws nothing again. */
export const useHeldByTouch = (matters: boolean): boolean =>
  useSyncExternalStore(
    subscribe,
    () => matters && isDown,
    () => false,
  );
