import { isValidElement, type ReactNode } from 'react';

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
type Finger = Partial<Record<Numbers, number>>;
type Handlers = Record<string, (event: Finger) => void>;
type Kind = 'pan' | 'tap' | 'pinch' | 'turn';
type Fingers = Record<Kind, Handlers>;
type Made = { kind: Kind; settings: Map<string, unknown>; handlers: Handlers };

const none = (): Fingers => ({ pan: {}, tap: {}, pinch: {}, turn: {} });
/** The handlers of the gestures that were made last, for a test to call. */
export const fingers = none();

const madeBy = new WeakMap<object, readonly Made[]>();
/** What listens on each view, by its test id. */
const listening = new Map<string, readonly Made[]>();

/** Takes any setting, and keeps the handlers. As on the phone, nothing reaches those of a gesture that is off. */
const gesture = (kind: Kind) => () => {
  const made: Made = { kind, settings: new Map(), handlers: {} };
  fingers[kind] = made.handlers;
  const chain: object = new Proxy(
    {},
    {
      get: (_target, setting: string) => (given: unknown) => {
        if (typeof given === 'function') {
          made.handlers[setting] = (event) => {
            if (made.settings.get('enabled') !== false) {
              given(event);
            }
          };
        } else {
          made.settings.set(setting, given);
        }
        return chain;
      },
    },
  );
  madeBy.set(chain, [made]);
  return chain;
};
const together = (...gestures: object[]) => {
  const all = {};
  madeBy.set(
    all,
    gestures.flatMap((each) => madeBy.get(each) ?? []),
  );
  return all;
};

/** The handlers of what listens on one view, where the page has more than one. */
export function fingersOn(testID: string): Fingers {
  return Object.assign(
    none(),
    ...(listening.get(testID) ?? []).map(({ kind, handlers }) => ({ [kind]: handlers })),
  ) as Fingers;
}

/** A finger that comes down on a view and leaves it again. It is a tap within the limits an iPhone keeps. */
export function touches(testID: string, at: Finger, { ms = 60, moved = 0 }: { ms?: number; moved?: number } = {}) {
  const tap = listening.get(testID)?.find(({ kind }) => kind === 'tap');
  const limit = (name: string, unset: number) => Number(tap?.settings.get(name) ?? unset);
  if (ms < limit('maxDuration', 500) && moved <= limit('maxDistance', Infinity)) {
    tap?.handlers.onEnd(at);
  }
}

type DetectorProps = { gesture: object; children?: ReactNode };
function GestureDetector({ gesture: given, children }: DetectorProps) {
  if (isValidElement<{ testID?: string }>(children) && children.props.testID) {
    listening.set(children.props.testID, madeBy.get(given) ?? []);
  }
  return children;
}

/** Stands in for `react-native-gesture-handler`. */
export const gestureHandler = {
  Gesture: {
    Pan: gesture('pan'),
    Tap: gesture('tap'),
    Pinch: gesture('pinch'),
    Rotation: gesture('turn'),
    Race: together,
    Simultaneous: together,
  },
  GestureDetector,
};
