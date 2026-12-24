// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { VideoPlayer } from 'expo-video';
import type { GhostPlacement } from '@boardsesh/video-compare';
import type { SharedValue } from 'react-native-reanimated';
import type { VideoCrop } from '../../../lib/video-compare/comparison';

type DrawnView = { children?: ReactNode; needsOffscreenAlphaCompositing?: boolean };

const { values, ends, together } = vi.hoisted(() => ({
  values: [] as { value: unknown }[],
  ends: [] as (() => void)[],
  /** For each view drawn last: whether Android fades it as one picture. */
  together: [] as (boolean | undefined)[],
}));

vi.mock('react-native', () => ({ StyleSheet: { create: (styles: Record<string, unknown>) => styles } }));
vi.mock('react-native-reanimated', () => ({
  default: {
    View: ({ children, needsOffscreenAlphaCompositing }: DrawnView) => {
      together.push(needsOffscreenAlphaCompositing);
      return <div>{children}</div>;
    },
  },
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

it('fades the video on top as one picture, so the one underneath shows through on Android', () => {
  const ghost = {
    placement: { value: { x: 0, y: 0, scale: 1, turn: 0 } } as SharedValue<GhostPlacement>,
    strength: { value: 0.5 } as SharedValue<number>,
  };
  const show = (look: typeof ghost | null) => (
    <CompareVideo
      player={{} as VideoPlayer}
      frame={FRAME}
      aspect={0.5}
      flipped={false}
      fills={false}
      crop={{ x: 0.5, y: 0.5, zoom: 1 }}
      onCrop={() => undefined}
      ghost={look}
      accessibilityLabel="You"
    />
  );
  together.length = 0;
  const { rerender } = render(show(null));
  expect(together).toContain(true);

  // Switched to Ghost while paused, Android would not pick up a change here.
  together.length = 0;
  rerender(show(ghost));
  expect(together).toContain(true);
});

const FRAME = { left: 0, top: 0, width: 200, height: 400 };
