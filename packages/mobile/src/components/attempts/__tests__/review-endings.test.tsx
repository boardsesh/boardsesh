// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Ending, EndingScan } from '../../../lib/attempts/use-ending-scan';
import { ReviewEndings } from '../ReviewEndings';

type Pressable = { children: ReactNode; onPress: () => void; testID?: string };
vi.mock('react-native', () => ({
  // The room for longer notes is not part of what anybody reads.
  View: ({ children, style, testID }: { children: ReactNode; style: unknown; testID?: string }) =>
    testID === 'note-room' ? null : (
      <div data-testid={testID} data-style={JSON.stringify(style)}>
        {children}
      </div>
    ),
  useWindowDimensions: () => ({ width: 375, fontScale: 1 }),
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, args?: Record<string, unknown>) => [key, ...Object.values(args ?? {})].join(' '),
  }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, testID }: Pressable) => (
    <button data-testid={testID} onClick={onPress}>
      {children}
    </button>
  ),
}));
afterEach(cleanup);

const start = vi.fn();
const scan = (patch: object = {}) =>
  ({
    enabled: true,
    running: false,
    interrupted: false,
    cooling: false,
    checked: 0,
    skipped: 0,
    total: 2,
    likely: [],
    uncertain: undefined,
    hints: new Map<string, Ending>(),
    trims: undefined,
    start,
    ...patch,
  }) as unknown as EndingScan;
const words = () => [...document.querySelectorAll('span')].map(({ textContent }) => textContent);
const show = (patch: object, hasOpen: boolean, single = false) => {
  cleanup();
  render(<ReviewEndings scan={scan(patch)} open={vi.fn()} single={single} hasOpen={hasOpen} />);
  return words();
};

it('finds sends while a video has no label, and only suggests trims after that', () => {
  expect(show({}, true)).toEqual(['bulk.scan', 'bulk.scanNote']);
  expect(show({}, false)).toEqual(['bulk.suggestTrims', 'bulk.suggestTrimsNote']);
  expect(show({ total: 1 }, false, true)).toEqual(['bulk.suggestTrims', 'bulk.suggestTrimsNote']);
  fireEvent.click(screen.getByTestId('review-endings'));
  expect(start).toHaveBeenCalledOnce();
  expect(show({ running: true, checked: 1 }, false)[0]).toBe('bulk.stopScan 1 2');
  expect(show({ interrupted: true, checked: 1 }, false)).toEqual(['bulk.retryScan', 'bulk.scanInterrupted 1 2']);
});

const cut = { startMs: 0, endMs: 6000 };
const offered = new Map([['a', cut]]);
const trims = { offered, selected: new Map(), remaining: 1, choose: vi.fn(), apply: vi.fn(), clear: vi.fn() };
const applied = { ...trims, selected: offered, remaining: 0 };
const hints = new Map<string, Ending>([['a', { priority: 'check', loop: [1, 6] }]]);
const press = () => fireEvent.click(screen.getByTestId('review-endings'));

it('ends a check of labelled videos with its trims, or says there are none', () => {
  expect(show({ checked: 2, hints }, false)).toEqual(['bulk.noTrims']);
  expect(show({ checked: 2, hints, trims }, false)).toEqual(['bulk.useTrims 1']);
  press();
  expect(trims.apply).toHaveBeenCalledOnce();
  expect(show({ checked: 2, hints, trims: applied }, false)).toEqual(['bulk.undoTrims 1', 'bulk.previewTrims']);
  press();
  expect(trims.clear).toHaveBeenCalledOnce();
  // Every video answered, with a cut still to undo.
  expect(show({ total: 0, trims: applied }, false)).toEqual(['bulk.undoTrims 1', 'bulk.previewTrims']);
  expect(show({ total: 0 }, false)).toEqual([]);
});

it('switches the one cut of a single video', () => {
  expect(show({ total: 1, checked: 1, trims }, true, true)).toEqual(['bulk.useTrim', 'bulk.noEndings']);
  press();
  expect(trims.choose).toHaveBeenLastCalledWith('a', true);
  expect(show({ total: 1, checked: 1, trims: applied }, true, true)).toEqual(['bulk.undoTrim']);
  press();
  expect(trims.choose).toHaveBeenLastCalledWith('a', false);
});

it('never shows more than one action and one note, with sends before trims', () => {
  const found = { checked: 2, hints, trims, likely: [{ id: 'a' }], uncertain: { id: 'b' } };
  const note = 'bulk.endingsFound 1 2';
  expect(show(found, true)).toEqual(['bulk.watchSends 1', note]);
  expect(show({ ...found, likely: [] }, true)).toEqual(['bulk.checkFinish', note]);
  const rest = { ...found, likely: [], uncertain: undefined };
  expect(show(rest, true)).toEqual(['bulk.useTrims 1', note]);
  expect(show({ ...rest, trims: undefined }, true)).toEqual(['bulk.watchEnding', note]);
  const missed = { ...rest, checked: 1, skipped: 1 };
  expect(show(missed, true)).toEqual(['bulk.useTrims 1', 'bulk.photosSkipped 1']);
  start.mockClear();
  expect(show({ ...missed, trims: applied }, true)).toEqual(['bulk.retryScan', 'bulk.photosSkipped 1']);
  press();
  expect(start).toHaveBeenCalledOnce();
});

it('counts the videos that look like sends', () => {
  expect(show({ checked: 2, likely: [{ id: 'a' }] }, true)[0]).toBe('bulk.watchSends 1');
});

it('keeps its height while there is an action, and leaves no gap without one', () => {
  const height = () => screen.queryByTestId('review-check')?.dataset.style?.match(/"minHeight":\d+/)?.[0];
  show({}, true);
  const before = height();
  expect(before).toBeDefined();
  show({ checked: 2, hints, trims }, false);
  expect(height()).toBe(before);
  show({ checked: 2, hints }, false);
  expect(height()).toBeUndefined();
  show({ total: 0 }, false);
  expect(screen.queryByTestId('review-check')).toBeNull();
});

it('gets the videos in iCloud after the labels that need a look, and before a new check or a trim', () => {
  const get = vi.fn();
  const cloud = { actions: [{ label: 'get', disabled: false, onPress: get, testID: 'get' }], note: 'in iCloud' };
  const first = (patch: object, hasOpen = true) => {
    cleanup();
    render(<ReviewEndings scan={scan(patch)} open={vi.fn()} single={false} hasOpen={hasOpen} cloud={cloud} />);
    return words()[0];
  };
  const found = { checked: 2, hints, trims };
  expect(first({ running: true, checked: 1 })).toBe('bulk.stopScan 1 2');
  expect(first({ ...found, likely: [{ id: 'a' }] })).toBe('bulk.watchSends 1');
  expect(first({ ...found, uncertain: { id: 'b' } })).toBe('bulk.checkFinish');
  expect([first(found), first({ checked: 1, skipped: 1 }), first({}), first({}, false)]).toEqual(Array(4).fill('get'));
  expect(words()).toEqual(['get', 'in iCloud']);
  fireEvent.click(screen.getByTestId('get'));
  expect(get).toHaveBeenCalledOnce();
});

it('keeps its height without a word where the videos can be in iCloud', () => {
  render(<ReviewEndings scan={scan({ total: 0 })} open={vi.fn()} single={false} hasOpen={false} keepsRoom />);
  expect(screen.getByTestId('review-check').dataset.style).toMatch(/minHeight/);
});
