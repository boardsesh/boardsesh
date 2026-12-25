import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue, type SharedValue } from 'react-native-reanimated';
import type { VideoLayout } from '@boardsesh/video-edit';
import type { Size } from '../video-compare/stage-layout';
import { focusAfter } from './video-focus';

type FocusGesture = {
  frame: Size;
  aspect: number;
  layout: SharedValue<VideoLayout>;
  /** Off everywhere but on Layout. A tap plays and pauses on every tab. */
  canMove: boolean;
  /** Told once, when the finger leaves. */
  onFocus: (layout: VideoLayout) => void;
  onTap: () => void;
};

/** Drags the video under its frame, to pick what shows. */
export function useFocusGesture({ frame, aspect, layout, canMove, onFocus, onTap }: FocusGesture) {
  const start = useSharedValue<VideoLayout | null>(null);
  return useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(canMove)
      .averageTouches(true)
      .onStart(() => {
        start.value = layout.value;
      })
      .onUpdate(({ translationX, translationY }) => {
        if (start.value) {
          layout.value = focusAfter(frame, aspect, start.value, { x: translationX, y: translationY });
        }
      })
      .onFinalize(() => {
        if (start.value) {
          start.value = null;
          runOnJS(onFocus)(layout.value);
        }
      });
    const tap = Gesture.Tap().onEnd(() => {
      runOnJS(onTap)();
    });
    return Gesture.Race(pan, tap);
  }, [frame, aspect, layout, canMove, onFocus, onTap, start]);
}
