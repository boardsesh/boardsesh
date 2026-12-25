import { useEffect, useRef, useState } from 'react';

/** Enough of `react-native-reanimated` to run Compare's hooks: values change at once, on one thread. */
export const reanimated = {
  ReduceMotion: { Never: 'never' },
  Easing: { linear: (progress: number) => progress },
  runOnJS: <Callback>(callback: Callback) => callback,
  runOnUI: <Worklet>(worklet: Worklet) => worklet,
  useAnimatedStyle: <Style>(style: () => Style) => style(),
  useSharedValue: <Value>(initial: Value) =>
    useState(() => ({
      value: initial,
      get() {
        return this.value;
      },
    }))[0],
  /** Looks once after every drawing. */
  useAnimatedReaction: <Seen>(look: () => Seen, react: (now: Seen, before: Seen | null) => void) => {
    const before = useRef<Seen | null>(null);
    useEffect(() => {
      const now = look();
      react(now, before.current);
      before.current = now;
    });
  },
  withTiming: (target: unknown) => target,
  cancelAnimation: () => {},
};
