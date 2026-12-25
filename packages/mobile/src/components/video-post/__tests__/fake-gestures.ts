import type { ReactNode } from 'react';

type Numbers =
  | 'x'
  | 'y'
  | 'translationX'
  | 'translationY'
  | 'focalX'
  | 'focalY'
  | 'anchorX'
  | 'anchorY'
  | 'scale'
  | 'rotation';
type Handlers = Record<string, (event: Partial<Record<Numbers, number>>) => void>;
/** The handlers of the gestures that were made last, for a test to call. */
export const fingers = { pan: {}, tap: {}, pinch: {}, turn: {} } as Record<'pan' | 'tap' | 'pinch' | 'turn', Handlers>;

/** Takes any setting, and keeps the handlers. */
const gesture = (name: keyof typeof fingers) => () => {
  fingers[name] = {};
  const chain: object = new Proxy(
    {},
    {
      get: (_target, setting: string) => (given: unknown) => {
        if (typeof given === 'function') {
          fingers[name][setting] = given as Handlers[string];
        }
        return chain;
      },
    },
  );
  return chain;
};

/** Stands in for `react-native-gesture-handler`. */
export const gestureHandler = {
  Gesture: {
    Pan: gesture('pan'),
    Tap: gesture('tap'),
    Pinch: gesture('pinch'),
    Rotation: gesture('turn'),
    Race: () => null,
    Simultaneous: () => null,
  },
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
};
