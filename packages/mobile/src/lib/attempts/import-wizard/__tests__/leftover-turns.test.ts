import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ AppState: { currentState: 'active' }, Platform: { OS: 'android' } }));
vi.mock('expo-battery', () => ({}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../can-split', () => ({ canSplit: () => true }));
vi.mock('../../ending-scan-engine', () => ({ endingScan: {} }));
vi.mock('../../import-pipeline/pipeline', () => ({ importPipeline: {} }));
vi.mock('../../read-ending', () => ({ readTurns: vi.fn() }));

import type { Archive } from '../../archive';
import { film } from '../../check-questions/__tests__/import';
import type { TurnScan } from '../../read-ending';
import type { ReviewClip } from '../../review';
import { createLeftoverTurns, leftoverTurns } from '../leftover-turns';

const twoTries: TurnScan = { breaks: [{ before: 30_000, at: 40_000, after: 50_000 }], openedMs: 90_000 };
const archive = { current: () => true } as unknown as Archive;
const long = (id: string, minutes = 0) => film(id, minutes, { durationMs: 90_000 });
const settle = () => vi.advanceTimersByTimeAsync(0);

function aPhone() {
  const now = { isInFront: true, isBusy: false, isLow: false };
  const listeners = new Set<() => void>();
  const listen = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  const looks: { id: string; answer: (scan?: TurnScan) => Promise<void> }[] = [];
  const read = (_archive: Archive, clip: ReviewClip) =>
    new Promise<TurnScan | undefined>((resolve) =>
      looks.push({
        id: clip.id,
        answer: async (scan) => {
          resolve(scan);
          await settle();
        },
      }),
    );
  const turns = createLeftoverTurns({
    phone: { canRead: () => true, read: read as never },
    isInFront: () => now.isInFront,
    subscribeFront: listen,
    isLowPower: async () => now.isLow,
    subscribeLowPower: listen,
    isBusy: () => now.isBusy,
    subscribeBusy: listen,
  });
  const change = async (over: Partial<typeof now>) => {
    Object.assign(now, over);
    [...listeners].forEach((listener) => listener());
    await settle();
  };
  const bring = async (...clips: ReviewClip[]) => {
    turns.bring(archive, clips);
    await settle();
  };
  return { turns, looks, change, bring };
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('looks at the long videos while the questions are on screen, one at a time', async () => {
  const { turns, looks, bring } = aPhone();
  await bring(long('a'), film('short', 1), long('b', 2));
  expect(looks).toEqual([]);
  const heard = vi.fn();
  turns.subscribe(heard);
  const hide = turns.show();
  await settle();
  expect(looks.map(({ id }) => id)).toEqual(['a']);
  await looks[0].answer(twoTries);
  expect([...turns.found(archive).keys()]).toEqual(['a']);
  expect(heard).toHaveBeenCalled();
  expect(looks.map(({ id }) => id)).toEqual(['a', 'b']);
  hide();
  await looks[1].answer({ breaks: [], openedMs: 90_000 });
  // What was found stays, for the next visit.
  expect([...turns.found(archive).keys()]).toEqual(['a']);
  expect(turns.found({} as Archive).size).toBe(0);
});

it.each([
  ['the app is away', { isInFront: false }, { isInFront: true }],
  ['another check reads, or was stopped or paused', { isBusy: true }, { isBusy: false }],
  ['the phone saves power', { isLow: true }, { isLow: false }],
])('waits while %s, and goes on after it', async (_, holdsUp, over) => {
  const { turns, looks, change, bring } = aPhone();
  await change(holdsUp);
  turns.show();
  await bring(long('a'));
  expect(looks).toEqual([]);
  await change(over);
  expect(looks.map(({ id }) => id)).toEqual(['a']);
});

it('is nothing on Android', () => {
  expect(leftoverTurns).toBeNull();
});
