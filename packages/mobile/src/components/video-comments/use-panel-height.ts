import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import { Easing, runOnJS, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { heightOf, landing, type CommentsLayout } from './comments-layout';

const GLIDE_MS = 260;

type PanelHeightOptions = {
  layout: CommentsLayout;
  /** How many points of it show now. The video looks at this too. */
  shown: SharedValue<number>;
  keyboard: number;
  /** Once it is out of sight. */
  onClosed: () => void;
};

/** Opens the comments, moves them between their two heights, with a finger or without, and closes them. */
export function usePanelHeight({ layout, shown, keyboard, onClosed }: PanelHeightOptions) {
  const reduceMotion = useReduceMotion();
  const [isTall, setTall] = useState(false);
  const settled = heightOf(layout, isTall, keyboard);
  const { most, half, isBeside } = layout;
  const duration = reduceMotion ? 0 : GLIDE_MS;

  // The keyboard goes with the comments, and must not bring them back.
  const isClosing = useRef(false);
  const mayDrag = useSharedValue(true);
  const start = useSharedValue(0);
  const glide = useCallback(
    (height: number) => {
      if (!isClosing.current) {
        shown.value = withTiming(height, { duration, easing: Easing.out(Easing.cubic) });
      }
    },
    [shown, duration],
  );
  useEffect(() => glide(settled), [glide, settled]);

  const close = useCallback(() => {
    if (isClosing.current) {
      return;
    }
    isClosing.current = true;
    mayDrag.value = false;
    Keyboard.dismiss();
    shown.value = withTiming(0, { duration, easing: Easing.out(Easing.cubic) }, (isDone) => {
      'worklet';
      if (isDone) {
        runOnJS(onClosed)();
      }
    });
  }, [mayDrag, shown, duration, onClosed]);

  const land = (where: ReturnType<typeof landing>) => {
    if (where === 'closed') {
      close();
      return;
    }
    if (where === 'half') {
      Keyboard.dismiss();
    }
    setTall(where === 'most');
    // Also when it lands where it came from, and then nothing else moves it back.
    glide(heightOf(layout, where === 'most', 0));
  };
  const latest = useRef(land);
  latest.current = land;
  const onLand = useCallback((where: ReturnType<typeof landing>) => latest.current(where), []);

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!isBeside)
        .maxPointers(1)
        .activeOffsetY([-8, 8])
        .failOffsetX([-24, 24])
        .onStart(() => {
          'worklet';
          start.value = shown.value;
        })
        .onUpdate(({ translationY }) => {
          'worklet';
          if (mayDrag.value) {
            shown.value = Math.min(most, Math.max(0, start.value - translationY));
          }
        })
        .onEnd(({ velocityY }) => {
          'worklet';
          if (mayDrag.value) {
            runOnJS(onLand)(landing(shown.value, velocityY, half, most));
          }
        }),
    [isBeside, start, shown, mayDrag, half, most, onLand],
  );
  return { settled, isTall, setTall, close, gesture };
}
