// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const scan = vi.hoisted(() => ({
  archive: null as unknown,
  readings: new Map<string, object>(),
  listeners: new Set<() => void>(),
  answerTrims: vi.fn(),
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../../lib/attempts/ending-scan-engine', () => ({
  endingScan: {
    state: () => scan,
    subscribe: (listener: () => void) => {
      scan.listeners.add(listener);
      return () => scan.listeners.delete(listener);
    },
    answerTrims: scan.answerTrims,
  },
}));

import type { Archive } from '../../../lib/attempts/archive';
import { film } from '../../../lib/attempts/check-questions/__tests__/import';
import { onlyIfShown } from '../../../lib/attempts/shown-trims';
import { useCardTrim } from '../use-card-trim';

const trim = { startMs: 2000, endMs: 9000 };
const reading = { listedMs: 20_000, opening: trim };
const [a, b] = ['a', 'b'].map((id) => film(id, 0, { durationMs: 20_000 }));
let archive: Archive;
const read = (id: string, found: object) =>
  act(() => {
    scan.readings = new Map(scan.readings).set(id, found);
    scan.listeners.forEach((listener) => listener());
  });
const open = (over: { hasSeveralTries?: boolean; hasLine?: boolean } = {}) =>
  renderHook(({ clip }) => useCardTrim(archive, clip, { hasSeveralTries: false, hasLine: true, ...over }), {
    initialProps: { clip: a },
  });
const canCut = (id: string, cut = trim) => onlyIfShown(archive, id, cut) !== undefined;

beforeEach(() => {
  vi.clearAllMocks();
  archive = {} as Archive;
  Object.assign(scan, { archive, readings: new Map() });
});

it('says the cut of the video on screen once it is read, and filing may use only that one', () => {
  const card = open();
  expect([card.result.current, canCut('a')]).toEqual([null, false]);
  read('a', reading);
  read('b', reading);
  expect(card.result.current).toMatchObject({ lengthMs: 7000 });
  expect([canCut('a'), canCut('b')]).toEqual([true, false]);
  card.rerender({ clip: b });
  // They had both in front of them now.
  expect([canCut('a'), canCut('b')]).toEqual([true, true]);
});

it('goes by what was on screen last, and not by a reading of after the card', () => {
  read('a', reading);
  const card = open();
  const later = { ...trim, startMs: 4000 };
  card.unmount();
  read('a', { ...reading, opening: later });
  expect([canCut('a', later), canCut('a')]).toEqual([false, true]);
});

it('takes the cut off with Undo trim', () => {
  read('a', reading);
  const card = open();
  card.result.current?.undo();
  expect(scan.answerTrims.mock.calls[0][0]).toEqual(new Map([['a', trim]]));
  expect(scan.answerTrims.mock.calls[0][1]()).toBe(false);
  read('a', { ...reading, isTrimUsed: false });
  expect([card.result.current, canCut('a')]).toEqual([null, false]);
});

it.each([{ hasLine: false }, { hasSeveralTries: true }])('has none on a card with %o', (over) => {
  read('a', reading);
  expect([open(over).result.current, canCut('a')]).toEqual([null, false]);
});
