import { useEffect, useRef, useState } from 'react';

/** Enough of `react-native-reanimated` to run Compare's hooks: values change at once, on one thread. */
export const reanimated = {
  Easing: { linear: (progress: number) => progress },
  ReduceMotion: { Never: 'never' },
  /** Straight lines between the steps. */
  interpolate: (value: number, steps: readonly number[], outputs: readonly number[]) => {
    const last = steps.findIndex((step) => value <= step);
    if (last <= 0) {
      return outputs.at(last) ?? 0;
    }
    const share = (value - steps[last - 1]) / (steps[last] - steps[last - 1]);
    return outputs[last - 1] + share * (outputs[last] - outputs[last - 1]);
  },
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
  FadeIn: { duration: () => undefined },
  cancelAnimation: () => {},
};
