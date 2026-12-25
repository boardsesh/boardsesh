import type { ReactNode } from 'react';
import { act } from '@testing-library/react';

type Finger = Partial<Record<string, number>>;
type Handler = (event: Finger, succeeded?: boolean) => void;
type Kind = 'pan' | 'hold' | 'tap';

/** The gestures that were made last, with what was set on each. */
const made: Record<Kind, Map<string, unknown>> = { pan: new Map(), hold: new Map(), tap: new Map() };

/** Takes any setting and keeps it. */
const gesture = (kind: Kind) => () => {
  const settings = new Map<string, unknown>();
  made[kind] = settings;
  const chain: object = new Proxy(
    {},
    {
      get: (_target, setting: string) => (given: unknown) => {
        settings.set(setting, given);
        return chain;
      },
    },
  );
  return chain;
};

/** Stands in for the `react-native-gesture-handler` module. */
export const gestureHandler = {
  Gesture: {
    Pan: gesture('pan'),
    LongPress: gesture('hold'),
    Tap: gesture('tap'),
    Race: () => null,
  },
  GestureDetector: ({ children }: { children: ReactNode }) => children,
};

const run = (kind: Kind, step: string, event: Finger = {}, succeeded?: boolean) => {
  const handler = made[kind].get(step);
  if (made[kind].get('enabled') === true && typeof handler === 'function') {
    act(() => (handler as Handler)(event, succeeded));
  }
};

/** What a finger does on the footage. */
export const finger = {
  taps: () => {
    run('tap', 'onEnd', {}, true);
    // A touch that was no hold ends all the same.
    run('hold', 'onFinalize', {}, false);
  },
  holds: () => run('hold', 'onStart'),
  letsGo: () => run('hold', 'onFinalize', {}, true),
  startsToDrag: () => run('pan', 'onStart'),
  drags: (translationX: number) => run('pan', 'onUpdate', { translationX }),
  endsDrag: (translationX: number) => {
    run('pan', 'onEnd', { translationX }, true);
    run('pan', 'onFinalize', { translationX }, true);
  },
  /** The phone takes the drag away, for a call or its own gesture. */
  losesDrag: (translationX: number) => {
    run('pan', 'onEnd', { translationX }, false);
    run('pan', 'onFinalize', { translationX }, false);
  },
  /** How it was set up. */
  settings: (kind: Kind) => made[kind],
};
