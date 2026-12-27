// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Ending, EndingScan } from '../../../lib/attempts/use-ending-scan';
import { ReviewEndings } from '../ReviewEndings';

type Pressable = { children: ReactNode; onPress: () => void; testID?: string };
vi.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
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

it('ends a check of labelled videos with its trims, or says there are none', () => {
  const hints = new Map<string, Ending>([['a', { priority: 'check', loop: [1, 6] }]]);
  const offered = new Map([['a', { startMs: 0, endMs: 6000 }]]);
  const trims = { offered, selected: new Map(), remaining: 1 };
  expect(show({ checked: 2, hints }, false)).toEqual(['bulk.noTrims']);
  expect(show({ checked: 2, hints, trims }, false)).toEqual(['bulk.useTrims 1']);
  const undo = ['bulk.undoTrims 1', 'bulk.previewTrims'];
  expect(show({ checked: 2, hints, trims: { ...trims, selected: offered, remaining: 0 } }, false)).toEqual(undo);
});

it('counts the videos that look like sends', () => {
  expect(show({ checked: 2, likely: [{ id: 'a' }] }, true)[0]).toBe('bulk.watchSends 1');
});
