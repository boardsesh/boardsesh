import { useState } from 'react';

/** Enough of `react-native-reanimated` to run Compare's hooks: values change at once, on one thread. */
export const reanimated = {
  Easing: { linear: (progress: number) => progress },
  runOnJS: <Callback>(callback: Callback) => callback,
  useAnimatedStyle: <Style>(style: () => Style) => style(),
  useSharedValue: <Value>(initial: Value) =>
    useState(() => ({
      value: initial,
      get() {
        return this.value;
      },
    }))[0],
  withTiming: (target: unknown) => target,
};
