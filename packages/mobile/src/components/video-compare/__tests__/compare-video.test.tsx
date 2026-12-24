// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { VideoPlayer } from 'expo-video';
import type { VideoCrop } from '../../../lib/video-compare/comparison';

const { values, ends } = vi.hoisted(() => ({
  values: [] as { value: unknown }[],
  ends: [] as (() => void)[],
}));

vi.mock('react-native', () => ({ StyleSheet: { create: (styles: Record<string, unknown>) => styles } }));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
  runOnJS: (run: unknown) => run,
  useAnimatedStyle: () => ({}),
  useSharedValue: (initial: unknown) =>
    useState(() => {
      const made = { value: initial };
      values.push(made);
      return made;
    })[0],
}));
vi.mock('react-native-gesture-handler', () => {
  const gesture = (): Record<string, unknown> =>
    new Proxy(
      {},
      {
        get: (_target, name) => (run: () => void) => {
          if (name === 'onEnd') {
            ends.push(run);
          }
          return gesture();
        },
      },
    );
  return {
    Gesture: { Pan: gesture, Pinch: gesture, Simultaneous: gesture },
    GestureDetector: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock('expo-video', () => ({ VideoView: () => null }));

import { CompareVideo } from '../CompareVideo';

it('follows a crop that changes from outside, and not its own coming back', () => {
  const saved: VideoCrop[] = [];
  const show = (crop: VideoCrop) => (
    <CompareVideo
      player={{} as VideoPlayer}
      frame={FRAME}
      aspect={0.5}
      flipped={false}
      fills
      crop={crop}
      onCrop={(next) => saved.push(next)}
      accessibilityLabel="You"
    />
  );
  const { rerender } = render(show({ x: 0.2, y: 0.5, zoom: 1 }));
  const [shown] = values;

  // Flipped: the mirrored crop is what has to show.
  rerender(show({ x: 0.8, y: 0.5, zoom: 1 }));
  expect(shown.value).toEqual({ x: 0.8, y: 0.5, zoom: 1 });

  // One finger is lifted and saves. The other has moved on by the time that comes back.
  shown.value = { x: 0.6, y: 0.5, zoom: 2 };
  ends.at(-1)?.();
  const movedOn = { x: 0.4, y: 0.5, zoom: 2 };
  shown.value = movedOn;
  rerender(show(saved[0]));
  expect(shown.value).toBe(movedOn);
});

const FRAME = { left: 0, top: 0, width: 200, height: 400 };
