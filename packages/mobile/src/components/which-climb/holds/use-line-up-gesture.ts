import { useMemo, type RefObject } from 'react';
import { Gesture, type GestureType } from 'react-native-gesture-handler';
import type { SharedValue } from 'react-native-reanimated';
import { moveLineUp, type Fit, type LineUp, type LineUpMove } from '../../../lib/which-climb/board-line-up';

const STILL: LineUpMove = { across: 0, down: 0, scale: 1, turn: 0, x: 0, y: 0 };

/** One finger moves the board over the video, two also make it bigger and turn it. `settle` runs after each of those. */
export function useLineUpGesture(
  lineUp: SharedValue<LineUp>,
  fit: Fit,
  frameHeight: number,
  handles: readonly RefObject<GestureType | undefined>[],
  settle: () => void,
) {
  return useMemo(() => {
    const { left, top, scale: points } = fit;
    // Each step by itself, so it doesn't matter which finger came first or goes first.
    const move = (step: Partial<LineUpMove>) => {
      'worklet';
      lineUp.value = moveLineUp(lineUp.value, { ...STILL, ...step }, frameHeight);
    };
    const pan = Gesture.Pan()
      .averageTouches(true)
      .requireExternalGestureToFail(...handles)
      .onChange(({ changeX, changeY }) => move({ across: changeX / points, down: changeY / points }))
      .onEnd(settle);
    const pinch = Gesture.Pinch()
      .onChange(({ scaleChange, focalX, focalY }) =>
        move({ scale: scaleChange, x: (focalX - left) / points, y: (focalY - top) / points }),
      )
      .onEnd(settle);
    const turn = Gesture.Rotation()
      .onChange(({ rotationChange, anchorX, anchorY }) =>
        move({ turn: rotationChange, x: (anchorX - left) / points, y: (anchorY - top) / points }),
      )
      .onEnd(settle);
    return Gesture.Simultaneous(pan, pinch, turn);
  }, [lineUp, fit, frameHeight, handles, settle]);
}
