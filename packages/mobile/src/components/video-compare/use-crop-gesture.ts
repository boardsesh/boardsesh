import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import type { VideoCrop } from '../../lib/video-compare/comparison';
import { cropAfter, MAX_ZOOM, type Size } from './stage-layout';

type CropGestureProps = {
  frame: Size;
  aspect: number;
  isEnabled: boolean;
  crop: VideoCrop;
  mostZoom?: number;
  onCrop: (crop: VideoCrop) => void;
};

/** One finger moves a video inside its frame and two zoom it. `shown` follows them, ahead of `crop`. */
export function useCropGesture({ frame, aspect, isEnabled, crop, mostZoom = MAX_ZOOM, onCrop }: CropGestureProps) {
  const shown = useSharedValue(crop);
  const start = useSharedValue(crop);
  const pinch = useSharedValue(1);
  const moved = useSharedValue({ x: 0, y: 0 });

  // A crop that did not come from these fingers, such as after a flip.
  const own = useRef(crop);
  useEffect(() => {
    if (crop !== own.current) {
      own.current = crop;
      shown.value = crop;
    }
  }, [crop, shown]);
  const keep = useCallback(
    (next: VideoCrop) => {
      own.current = next;
      onCrop(next);
    },
    [onCrop],
  );

  const gesture = useMemo(() => {
    const begin = () => {
      'worklet';
      start.value = shown.value;
      pinch.value = 1;
      moved.value = { x: 0, y: 0 };
    };
    const apply = () => {
      'worklet';
      shown.value = cropAfter(frame, aspect, start.value, moved.value, pinch.value, mostZoom);
    };
    const save = () => {
      'worklet';
      runOnJS(keep)(shown.value);
    };
    // Every touch begins the pan, also the first finger of a pinch, so it takes the starting point for both.
    const pan = Gesture.Pan()
      .enabled(isEnabled)
      .averageTouches(true)
      .onBegin(begin)
      .onUpdate((event) => {
        moved.value = { x: event.translationX, y: event.translationY };
        apply();
      })
      .onEnd(save);
    const zoom = Gesture.Pinch()
      .enabled(isEnabled)
      .onUpdate((event) => {
        pinch.value = event.scale;
        apply();
      })
      .onEnd(save);
    return Gesture.Simultaneous(pan, zoom);
  }, [frame, aspect, isEnabled, mostZoom, keep, shown, start, pinch, moved]);

  return { shown, gesture };
}
