import { useEffect, type ReactNode } from 'react';
import { act } from '@testing-library/react';
import { vi } from 'vitest';

type Finger = Partial<Record<string, number>>;
type Handler = (event: Finger, succeeded?: boolean) => void;
/** `swipe` is the pan that goes up and down, over all pages. The others are on one video. */
type Kind = 'pan' | 'hold' | 'tap' | 'swipe' | 'scroll';
type Made = { kind: Kind; settings: Map<string, unknown> };

const madeBy = new WeakMap<object, readonly Made[]>();
/** The gestures on the screen, of every page. */
const mounted = new Set<Made>();

/** Takes any setting and keeps it. */
const gesture = (kind: Kind) => () => {
  const made: Made = { kind, settings: new Map() };
  const chain: object = new Proxy(
    {},
    {
      get: (_target, setting: string) => (given: unknown) => {
        made.settings.set(setting, given);
        if (setting === 'activeOffsetY') {
          made.kind = 'swipe';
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

function GestureDetector({ gesture: given, children }: { gesture: object; children: ReactNode }) {
  useEffect(() => {
    const made = madeBy.get(given) ?? [];
    made.forEach((each) => mounted.add(each));
    return () => made.forEach((each) => mounted.delete(each));
  }, [given]);
  return children;
}

type ListProps<Item> = {
  data: readonly Item[];
  keyExtractor: (item: Item) => string;
  renderItem: (row: { item: Item; index: number }) => ReactNode;
};

/** Stands in for the `react-native-gesture-handler` module. */
export const gestureHandler = {
  Gesture: {
    Pan: gesture('pan'),
    LongPress: gesture('hold'),
    Tap: gesture('tap'),
    Native: gesture('scroll'),
    Race: together,
  },
  GestureDetector,
  /** A short row. All of it is on the screen. */
  FlatList: <Item,>({ data, keyExtractor, renderItem }: ListProps<Item>) =>
    data.map((item, index) => <li key={keyExtractor(item)}>{renderItem({ item, index })}</li>),
};

const all = (kind: Kind) => [...mounted].filter((made) => made.kind === kind);
const isOn = ({ settings }: Made) => settings.get('enabled') === true;

const run = (kind: Kind, step: string, event: Finger = {}, succeeded?: boolean) => {
  const handler = all(kind).find(isOn)?.settings.get(step);
  if (typeof handler === 'function') {
    act(() => (handler as Handler)(event, succeeded));
  }
};

let sinceStart = 0;
/** A tap so many milliseconds after the last one, with its own clock: a test has no time to wait for that. */
const tap = (after: number, at: Finger) => {
  sinceStart += after;
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000 + sinceStart);
  run('tap', 'onEnd', at, true);
  now.mockRestore();
  // A touch that was no hold ends all the same.
  run('hold', 'onFinalize', {}, false);
};

/** What a finger does on the footage. */
export const finger = {
  /** Long after the last one. */
  taps: () => tap(5000, { x: 0, y: 0 }),
  /** So many milliseconds after the last tap. */
  tapsAgain: (after: number, at: { x: number; y: number } = { x: 0, y: 0 }) => tap(after, at),
  tapsTwice: (at?: { x: number; y: number }) => {
    finger.taps();
    finger.tapsAgain(200, at);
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
  /** Down over the page, and up again. `isWhole` is false when the phone took it away. */
  pullsDown: (translationY: number, velocityY = 0, isWhole = true) => {
    finger.goesUpOrDown();
    finger.isUpAgain(translationY, velocityY, isWhole);
  },
  /** The same in two halves. `translationY` is how far down it is from where it started. */
  goesUpOrDown: () => run('swipe', 'onStart'),
  isUpAgain: (translationY: number, velocityY = 0, isWhole = true) =>
    run('swipe', 'onEnd', { translationY, velocityY }, isWhole),
  /** On how many videos a gesture is listening right now. */
  listening: (kind: Kind) => all(kind).filter(isOn).length,
  /** How it was set up. */
  settings: (kind: Kind) => (all(kind).find(isOn) ?? all(kind)[0])?.settings ?? new Map<string, unknown>(),
};
