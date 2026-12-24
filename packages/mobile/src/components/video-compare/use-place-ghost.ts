import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import type { GhostPlacement } from '@boardsesh/video-compare';
import { ghostAfter, NO_TOUCH } from './place-ghost';
import type { Rect } from './stage-layout';

/** One finger moves the ghost over the video below it, two make it bigger and turn it. */
export function usePlaceGhost(frame: Rect | null, ghost: SharedValue<GhostPlacement>, enabled: boolean) {
  const start = useSharedValue(ghost.get());
  const touch = useSharedValue(NO_TOUCH);
  return useMemo(() => {
    const change = (part: Partial<typeof NO_TOUCH>) => {
      'worklet';
      if (frame) {
        touch.value = { ...touch.value, ...part };
        ghost.value = ghostAfter(frame, start.value, touch.value);
      }
    };
    const usable = enabled && frame !== null;
    // Every touch begins the pan, also the first finger of a pinch, so it takes the starting point for all three.
    const pan = Gesture.Pan()
      .enabled(usable)
      .averageTouches(true)
      .onBegin(() => {
        start.value = ghost.value;
        touch.value = NO_TOUCH;
      })
      .onUpdate(({ translationX, translationY }) => change({ moved: { x: translationX, y: translationY } }));
    const pinch = Gesture.Pinch()
      .enabled(usable)
      .onStart(({ focalX, focalY }) => {
        // One finger may have dragged the ghost before the second came down.
        const { moved } = touch.value;
        change({ focus: { x: focalX - moved.x, y: focalY - moved.y } });
      })
      .onUpdate(({ scale }) => change({ pinch: scale }));
    const turn = Gesture.Rotation()
      .enabled(usable)
      .onUpdate(({ rotation }) => change({ turned: (rotation * 180) / Math.PI }));
    return Gesture.Simultaneous(pan, pinch, turn);
  }, [frame, ghost, enabled, start, touch]);
}
