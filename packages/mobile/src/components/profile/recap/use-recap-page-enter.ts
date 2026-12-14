import { useEffect, useRef } from 'react';
import { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { timing } from '../../../theme/animations';

// A new page eases in from the side it came from. Under Reduce Motion it only fades.
const ENTER_OFFSET = 16;

/** The page host's style: fades the new page in, sliding it a few points unless motion is reduced. */
export function useRecapPageEnter(index: number, reduceMotion: boolean) {
  const opacity = useSharedValue(1);
  const offset = useSharedValue(0);
  const previous = useRef(index);

  useEffect(() => {
    if (previous.current === index) {
      return;
    }
    const direction = index > previous.current ? 1 : -1;
    previous.current = index;
    opacity.value = 0;
    opacity.value = withTiming(1, { duration: timing.normal });
    offset.value = reduceMotion ? 0 : direction * ENTER_OFFSET;
    offset.value = withTiming(0, { duration: timing.normal });
  }, [index, reduceMotion, opacity, offset]);

  return useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ translateX: offset.value }] }));
}
