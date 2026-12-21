// Minimal react-native-reanimated stand-in for suites that render the whole
// play drawer (`vi.mock('react-native-reanimated', () => import(...))`).
// Animated.View renders its children, animated styles are empty, and shared
// values keep one ref across renders. `createAnimatedComponent` returns the
// component unchanged, because modules such as PressableSurface wrap Pressable
// when they load, and the drawer reaches them through its header view.
import { createElement, useRef, type ReactNode } from 'react';

export default {
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  createAnimatedComponent: <T>(component: T) => component,
};

export const useAnimatedStyle = () => ({});

export const useAnimatedReaction = () => undefined;

export const useSharedValue = <T>(initial: T) => useRef({ value: initial }).current;

export const runOnJS = <T>(fn: T) => fn;
