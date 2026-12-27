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
  /** All of the video shows, with bars, and there is no crop to move. Spreading two fingers ends that. */
  isWhole?: boolean;
  /** Left out where the video always fills its frame. Pinching further than filling it asks for all of the video. */
  onWhole?: (isWhole: boolean) => void;
};

/** Two fingers that hardly spread are only resting on the video. */
const SPREAD = 1.05;
/** Pinched this much smaller than what fills the frame, they want all of it. */
const PINCHED = 0.9;

/** One finger moves a video inside its frame and two zoom it. `shown` follows them, ahead of `crop`. */
export function useCropGesture({
  frame,
  aspect,
  isEnabled,
  crop,
  mostZoom = MAX_ZOOM,
  onCrop,
  isWhole = false,
  onWhole,
}: CropGestureProps) {
  const shown = useSharedValue(crop);
  const start = useSharedValue(crop);
  const pinch = useSharedValue(1);
  const moved = useSharedValue({ x: 0, y: 0 });
  const hasAsked = useSharedValue(false);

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
      .enabled(isEnabled && !isWhole)
      .averageTouches(true)
      .onBegin(begin)
      .onUpdate((event) => {
        moved.value = { x: event.translationX, y: event.translationY };
        apply();
      })
      .onEnd(save);
    const zoom = Gesture.Pinch()
      .enabled(isEnabled)
      .onBegin(() => {
        hasAsked.value = false;
        if (isWhole) {
          // Nothing moved it before this, and the same fingers go on zooming once it fills the frame.
          begin();
        }
      })
      .onUpdate((event) => {
        if (!isWhole) {
          pinch.value = event.scale;
          apply();
        } else if (onWhole && event.scale > SPREAD && !hasAsked.value) {
          hasAsked.value = true;
          runOnJS(onWhole)(false);
        }
      })
      .onEnd(() => {
        if (isWhole) {
          return;
        }
        save();
        if (onWhole && start.value.zoom * pinch.value < PINCHED) {
          runOnJS(onWhole)(true);
        }
      });
    return Gesture.Simultaneous(pan, zoom);
  }, [frame, aspect, isEnabled, mostZoom, keep, isWhole, onWhole, shown, start, pinch, moved, hasAsked]);

  return { shown, gesture };
}
