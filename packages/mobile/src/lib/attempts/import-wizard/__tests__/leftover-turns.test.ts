import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ AppState: { currentState: 'active' }, Platform: { OS: 'android' } }));
vi.mock('expo-battery', () => ({ isLowPowerModeEnabledAsync: async () => false }));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../can-split', () => ({ canFindTries: () => true, canSplit: () => true }));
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
  const now = { isInFront: true, isBusy: false, isLow: false, stopped: null as string | null | undefined };
  const listeners = new Set<() => void>();
  const listen = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  const looks: { id: string; signal: AbortSignal; answer: (scan?: TurnScan) => Promise<void> }[] = [];
  const read = (_archive: Archive, clip: ReviewClip, signal: AbortSignal) =>
    new Promise<TurnScan | undefined>((resolve) =>
      looks.push({
        id: clip.id,
        signal,
        answer: async (scan) => {
          resolve(scan);
          await settle();
        },
      }),
    );
  const turns = createLeftoverTurns({
    phone: { canRead: () => true, read: read as never },
    isInFront: () => now.isInFront,
    subscribeAppState: listen,
    isLowPower: async () => now.isLow,
    subscribeLowPower: listen,
    isBusy: () => now.isBusy,
    stoppedRun: () => now.stopped,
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
  return { turns, looks, change, bring, listeners };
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

it('stops the read on its way when the questions leave the screen, keeps nothing of it, and reads it again', async () => {
  const { turns, looks, bring } = aPhone();
  const hide = turns.show();
  await bring(long('a'));
  expect(looks[0].signal.aborted).toBe(false);
  hide();
  expect(looks[0].signal.aborted).toBe(true);
  await looks[0].answer(twoTries);
  expect([turns.found(archive).size, looks.length]).toEqual([0, 1]);
  turns.show();
  await settle();
  expect(looks.map(({ id }) => id)).toEqual(['a', 'a']);
  await looks[1].answer(twoTries);
  expect([...turns.found(archive).keys()]).toEqual(['a']);
});

it('reads nothing after a Stop of the import until they ask, and a new Stop counts again', async () => {
  const { turns, looks, change, bring } = aPhone();
  await change({ stopped: 'run' });
  turns.show();
  await bring(long('a'), long('b', 2));
  expect(looks).toEqual([]);
  turns.ask();
  await settle();
  expect(looks.map(({ id }) => id)).toEqual(['a']);
  // The import goes on and is stopped again before the look is through.
  await change({ stopped: null });
  await change({ stopped: 'run' });
  await looks[0].answer(twoTries);
  expect(looks).toHaveLength(1);
  // It goes on once more, and is done.
  await change({ stopped: null });
  expect(looks.map(({ id }) => id)).toEqual(['a', 'b']);
});

it('lifts a Stop only for the look that they asked for', async () => {
  const { turns, looks, change, bring } = aPhone();
  await change({ stopped: 'run' });
  const hide = turns.show();
  await bring(long('a'));
  turns.ask();
  await settle();
  await looks[0].answer(twoTries);
  await bring(long('a'), long('b', 2));
  expect(looks.map(({ id }) => id)).toEqual(['a']);
  turns.ask();
  await settle();
  expect(looks.map(({ id }) => id)).toEqual(['a', 'b']);
  // They leave before it is through. The next visit doesn't go on by itself.
  hide();
  await looks[1].answer(twoTries);
  turns.show();
  await settle();
  expect(looks).toHaveLength(2);
});

it('leaves nobody listening, however often they ask', async () => {
  const { turns, looks, listeners, change, bring } = aPhone();
  await change({ stopped: 'run' });
  // From the last page, before the questions are there.
  turns.ask();
  const hide = turns.show();
  await bring(long('a'));
  const atRest = listeners.size;
  for (let count = 0; count < 5; count += 1) {
    turns.ask();
  }
  await settle();
  expect([looks.length, listeners.size]).toEqual([1, atRest]);
  await looks[0].answer(twoTries);
  hide();
  expect(listeners.size).toBe(0);
});

it('reads nothing until it is known whether the last import was stopped', async () => {
  const { turns, looks, change, bring } = aPhone();
  await change({ stopped: undefined });
  turns.show();
  await bring(long('a'));
  expect(looks).toEqual([]);
  await change({ stopped: null });
  expect(looks).toHaveLength(1);
});

it('starts no read when they left while the phone said whether it saves power', async () => {
  const { turns, looks } = aPhone();
  turns.bring(archive, [long('a')]);
  turns.show()();
  await settle();
  expect(looks).toEqual([]);
  turns.show();
  await settle();
  expect(looks).toHaveLength(1);
});

it('looks for tries on Android when the native reader and cutter are present', () => {
  expect(leftoverTurns).not.toBeNull();
});

it('withdraws split suggestions immediately after an edit even when low power blocks a new read', async () => {
  const { turns, looks, bring, change } = aPhone();
  const hide = turns.show();
  await bring({ ...long('a'), sourceRevision: 1 });
  await looks[0].answer(twoTries);
  expect(turns.found(archive).has('a')).toBe(true);
  await change({ isLow: true });
  const heard = vi.fn();
  const leave = turns.subscribe(heard);
  await bring({ ...long('a'), sourceRevision: 2 });
  expect(heard).toHaveBeenCalledOnce();
  expect(turns.found(archive).size).toBe(0);
  expect(looks).toHaveLength(1);
  leave();
  hide();
});

it.each([twoTries, undefined])('reads the new edit when the source changes during a read (%o)', async (late) => {
  const { turns, looks, bring } = aPhone();
  const hide = turns.show();
  await bring({ ...long('a'), sourceRevision: 1 });
  await bring({ ...long('a'), sourceRevision: 2 });
  await looks[0].answer(late);
  expect(turns.found(archive).size).toBe(0);
  expect(looks[1].id).toBe('a');
  await looks[1].answer(twoTries);
  expect(turns.found(archive).has('a')).toBe(true);
  hide();
});

it('discards a pending split when leaving and reads it again on return', async () => {
  const { turns, looks, change, bring } = aPhone();
  const hide = turns.show();
  await bring(long('a'));
  await change({ isInFront: false });
  expect(looks[0].signal.aborted).toBe(true);
  await looks[0].answer(twoTries);
  expect(turns.found(archive).size).toBe(0);
  await change({ isInFront: true });
  expect(looks[1].id).toBe('a');
  await looks[1].answer(twoTries);
  expect(turns.found(archive).has('a')).toBe(true);
  hide();
});
