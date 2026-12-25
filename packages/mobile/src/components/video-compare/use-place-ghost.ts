import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { GHOST_AT_REST, type GhostPlacement } from '@boardsesh/video-compare';
import { ghostAfter, NO_TOUCH } from './place-ghost';
import type { Rect } from './stage-layout';

/** One finger moves the ghost over the video below it, two make it bigger and turn it. Off without `onPlace`. */
export function usePlaceGhost(
  frame: Rect | null,
  ghost: SharedValue<GhostPlacement>,
  /** Told when fingers start to move it, and again when they are done. */
  onPlace: ((placed: GhostPlacement) => void) | null,
) {
  const start = useSharedValue(GHOST_AT_REST);
  const touch = useSharedValue(NO_TOUCH);
  return useMemo(() => {
    const change = (part: Partial<typeof NO_TOUCH>) => {
      'worklet';
      if (frame) {
        touch.value = { ...touch.value, ...part };
        ghost.value = ghostAfter(frame, start.value, touch.value);
      }
    };
    const tell = () => {
      'worklet';
      if (onPlace) {
        runOnJS(onPlace)(ghost.value);
      }
    };
    // A pinch and a turn go around one spot, from whichever of the two starts first.
    // Another spot halfway would make the ghost jump.
    const beginAround = (x: number, y: number) => {
      'worklet';
      const { moved, focus } = touch.value;
      // One finger may have dragged the ghost before the second came down.
      change({ focus: focus ?? { x: x - moved.x, y: y - moved.y } });
      tell();
    };
    const usable = onPlace !== null && frame !== null;
    // Every touch begins the pan, also the first finger of a pinch, so it takes the starting point for all three.
    const pan = Gesture.Pan()
      .enabled(usable)
      .averageTouches(true)
      .onBegin(() => {
        start.value = ghost.value;
        touch.value = NO_TOUCH;
      })
      .onStart(tell)
      .onUpdate(({ translationX, translationY }) => change({ moved: { x: translationX, y: translationY } }))
      .onEnd(tell);
    const pinch = Gesture.Pinch()
      .enabled(usable)
      .onStart(({ focalX, focalY }) => beginAround(focalX, focalY))
      .onUpdate(({ scale }) => change({ pinch: scale }))
      .onEnd(tell);
    const turn = Gesture.Rotation()
      .enabled(usable)
      .onStart(({ anchorX, anchorY }) => beginAround(anchorX, anchorY))
      .onUpdate(({ rotation }) => change({ turned: (rotation * 180) / Math.PI }))
      .onEnd(tell);
    return Gesture.Simultaneous(pan, pinch, turn);
  }, [frame, ghost, onPlace, start, touch]);
}
