import { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '../../hooks/use-reduce-motion';

export const FADE_MS = 160;

/** For what goes away over a video and comes back. Whoever uses it also takes the finger from what is away. */
export function useFade(isAway: boolean) {
  const reduceMotion = useReduceMotion();
  return useAnimatedStyle(
    () => ({ opacity: withTiming(isAway ? 0 : 1, { duration: reduceMotion ? 0 : FADE_MS }) }),
    [isAway, reduceMotion],
  );
}
