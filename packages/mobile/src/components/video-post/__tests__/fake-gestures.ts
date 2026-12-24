import type { ReactNode } from 'react';

type Handlers = Record<string, (event: Partial<Record<'x' | 'translationX', number>>) => void>;
/** The handlers of the gestures that were made last, for a test to call. */
export const fingers = { pan: {}, tap: {} } as Record<'pan' | 'tap', Handlers>;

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
  Gesture: { Pan: gesture('pan'), Tap: gesture('tap'), Race: () => null },
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
};
