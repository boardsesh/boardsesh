import { useMemo, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';

/** Two taps with no more than this between them are one double tap, as in the player. */
const DOUBLE_TAP_MS = 350;

/**
 * A tap on the picture plays it, at once. The second of two quick ones takes that back and shows as much of the video
 * as there is to see. Waiting for a second tap would hold back every pause.
 */
export function useCropTaps(onTap: () => void, onTapAgain: (() => void) | null) {
  const tappedAt = useRef(-Infinity);
  return useMemo(
    () =>
      Gesture.Tap()
        .runOnJS(true)
        .onEnd(() => {
          onTap();
          const now = Date.now();
          if (onTapAgain && now - tappedAt.current < DOUBLE_TAP_MS) {
            tappedAt.current = -Infinity;
            onTapAgain();
          } else {
            tappedAt.current = now;
          }
        }),
    [onTap, onTapAgain],
  );
}
